/**
 * The shared template database: built once per migration hash, under a
 * cluster-wide advisory lock, and never connected to afterwards.
 */
import { z } from 'zod';
import { computeMigrationHash } from './migration-hash';
import {
    BUILDING_SUFFIX,
    buildingTemplatePattern,
    DbPrefixSchema,
    DEFAULT_DB_PREFIX,
    PostgresUrlSchema,
    quoteDbName,
    templateDbName,
    templatePattern,
    withDatabase
} from './names';
import {
    createPgClient,
    databaseExists,
    listDatabases,
    parseCreationMarker,
    type SqlClient,
    type SqlClientFactory,
    SqlClientFactorySchema,
    withClient,
    writeCreationMarker
} from './sql-client';

/**
 * Advisory-lock statements. The key is one constant for every hash and every
 * prefix: all template builds and prunes in the cluster are serialised. Advisory
 * locks are scoped to the database the session is connected to, so every caller
 * must take it through the same maintenance DB (`adminUrl` → `postgres`).
 */
export const TEMPLATE_LOCK_SQL = "SELECT pg_advisory_lock(hashtext('hospeda_it_tpl'))";
/** Releases {@link TEMPLATE_LOCK_SQL}. */
export const TEMPLATE_UNLOCK_SQL = "SELECT pg_advisory_unlock(hashtext('hospeda_it_tpl'))";

const TERMINATE_SQL =
    'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()';

const ClockSchema = z.custom<() => Date>((value) => typeof value === 'function');

const EnsureTemplateInputSchema = z.object({
    adminUrl: PostgresUrlSchema,
    migrationsDir: z.string().min(1),
    runMigrations: z.custom<(dbUrl: string) => Promise<void>>(
        (value) => typeof value === 'function',
        'runMigrations must be a function'
    ),
    prefix: DbPrefixSchema.optional(),
    clientFactory: SqlClientFactorySchema.optional(),
    now: ClockSchema.optional()
});

/** Input for {@link ensureTemplate}. */
export interface EnsureTemplateInput {
    /** URL to the `postgres` maintenance DB. */
    readonly adminUrl: string;
    /** Absolute path to `packages/db/src/migrations` (keys the template). */
    readonly migrationsDir: string;
    /** Suite-provided migrator (drizzle-kit migrate + extras). Must close its connections. */
    readonly runMigrations: (dbUrl: string) => Promise<void>;
    /** Namespace override (`HOSPEDA_TEST_DB_PREFIX`); default `hospeda_it`. */
    readonly prefix?: string;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
    /** Test seam: clock for the creation marker. */
    readonly now?: () => Date;
}

/** Output of {@link ensureTemplate}. */
export interface EnsureTemplateOutput {
    /** `<prefix>_tpl_<hash8>`. */
    readonly templateName: string;
    /** True when this call built it; false when it was reused. */
    readonly created: boolean;
}

/** Drops every half-built template. Only call while holding the template lock. */
async function dropLeftoverBuilds(client: SqlClient, prefix: string): Promise<void> {
    const pattern = buildingTemplatePattern(prefix);
    const leftovers = (await listDatabases(client, `${prefix}_tpl_`)).filter((db) =>
        pattern.test(db.name)
    );
    for (const db of leftovers) {
        const quoted = quoteDbName(db.name);
        // A build that crashed after sealing left a template, which DROP refuses.
        await client.query(`ALTER DATABASE ${quoted} WITH IS_TEMPLATE false`);
        await client.query(`DROP DATABASE IF EXISTS ${quoted} WITH (FORCE)`);
    }
}

/** Builds `<name>__building`, migrates it, seals it and publishes it under `name`. */
async function buildTemplate(input: {
    readonly client: SqlClient;
    readonly adminUrl: string;
    readonly templateName: string;
    readonly runMigrations: (dbUrl: string) => Promise<void>;
    readonly createdAt: Date;
}): Promise<void> {
    const { client, templateName } = input;
    const buildingName = `${templateName}${BUILDING_SUFFIX}`;
    const building = quoteDbName(buildingName);

    await client.query(`CREATE DATABASE ${building}`);
    try {
        await input.runMigrations(withDatabase({ url: input.adminUrl, dbName: buildingName }));
        // A migrator that leaked a pool would block the rename (and every clone).
        await client.query(TERMINATE_SQL, [buildingName]);
        await writeCreationMarker(client, building, input.createdAt);
        // Sealed: cloneable by any CREATEDB role, and nobody can connect to it again.
        await client.query(
            `ALTER DATABASE ${building} WITH IS_TEMPLATE true ALLOW_CONNECTIONS false`
        );
        // Publishing is the last step: the final name exists only once it is complete.
        await client.query(`ALTER DATABASE ${building} RENAME TO ${quoteDbName(templateName)}`);
    } catch (error) {
        await client
            .query(`ALTER DATABASE ${building} WITH IS_TEMPLATE false`)
            .catch(() => undefined);
        await client
            .query(`DROP DATABASE IF EXISTS ${building} WITH (FORCE)`)
            .catch(() => undefined);
        throw new Error(`[test-db] building template ${templateName} failed`, { cause: error });
    }
}

/**
 * Ensures `<prefix>_tpl_<hash8>` exists; creates it under a cluster-wide advisory
 * lock.
 *
 * Sequence: check (fast path, no lock) → `pg_advisory_lock` → re-check → drop any
 * leftover `__building` DB → create `<name>__building` → run migrations → seal
 * (`IS_TEMPLATE true`, `ALLOW_CONNECTIONS false`) → rename to the final name →
 * `pg_advisory_unlock`. The admin client is always closed before returning, and
 * the template is never connected to after its build.
 *
 * @param input - {@link EnsureTemplateInput}
 * @returns {@link EnsureTemplateOutput}
 * @throws {Error} On invalid input or a failed build (the half-built DB is dropped)
 *
 * @example
 * ```ts
 * const { templateName, created } = await ensureTemplate({ adminUrl, migrationsDir, runMigrations });
 * console.log(created ? `template built: ${templateName}` : `template reused: ${templateName}`);
 * ```
 */
export async function ensureTemplate(input: EnsureTemplateInput): Promise<EnsureTemplateOutput> {
    const parsed = EnsureTemplateInputSchema.parse(input);
    const prefix = parsed.prefix ?? DEFAULT_DB_PREFIX;
    const factory = parsed.clientFactory ?? createPgClient;
    const now = parsed.now ?? (() => new Date());
    const { hash8 } = computeMigrationHash({ migrationsDir: parsed.migrationsDir });
    const templateName = templateDbName({ prefix, hash8 });

    return withClient({
        factory,
        url: parsed.adminUrl,
        work: async (client) => {
            if (await databaseExists(client, templateName)) return { templateName, created: false };

            await client.query(TEMPLATE_LOCK_SQL);
            try {
                // Another process may have built it while this one waited for the lock.
                if (await databaseExists(client, templateName)) {
                    return { templateName, created: false };
                }
                await dropLeftoverBuilds(client, prefix);
                await buildTemplate({
                    client,
                    adminUrl: parsed.adminUrl,
                    templateName,
                    runMigrations: parsed.runMigrations,
                    createdAt: now()
                });
                return { templateName, created: true };
            } finally {
                await client.query(TEMPLATE_UNLOCK_SQL);
            }
        }
    });
}

const PruneTemplatesInputSchema = z.object({
    adminUrl: PostgresUrlSchema,
    keep: z.number().int().min(1).max(50).optional(),
    prefix: DbPrefixSchema.optional(),
    clientFactory: SqlClientFactorySchema.optional()
});

/** Input for {@link pruneTemplates}. */
export interface PruneTemplatesInput {
    /** URL to the `postgres` maintenance DB. */
    readonly adminUrl: string;
    /** How many of the newest templates survive. Default 3. */
    readonly keep?: number;
    /** Namespace override; default `hospeda_it`. */
    readonly prefix?: string;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
}

/** Output of {@link pruneTemplates}. */
export interface PruneTemplatesOutput {
    /** Templates dropped, oldest first. */
    readonly dropped: readonly string[];
    /** Templates kept, newest first. */
    readonly kept: readonly string[];
}

/**
 * Drops all but the `keep` newest templates (the `pnpm test:db:prune-templates`
 * script). Templates are never dropped automatically anywhere else.
 *
 * Only finished templates that carry this package's creation marker count;
 * an unmarked template is left alone. A template with open connections is
 * skipped. Runs under the template lock so it never races a build.
 *
 * @param input - {@link PruneTemplatesInput}
 * @returns {@link PruneTemplatesOutput}
 */
export async function pruneTemplates(input: PruneTemplatesInput): Promise<PruneTemplatesOutput> {
    const parsed = PruneTemplatesInputSchema.parse(input);
    const prefix = parsed.prefix ?? DEFAULT_DB_PREFIX;
    const keep = parsed.keep ?? 3;
    const pattern = templatePattern(prefix);

    return withClient({
        factory: parsed.clientFactory ?? createPgClient,
        url: parsed.adminUrl,
        work: async (client) => {
            await client.query(TEMPLATE_LOCK_SQL);
            try {
                const templates = (await listDatabases(client, `${prefix}_tpl_`))
                    .filter((db) => pattern.test(db.name))
                    .map((db) => ({ ...db, createdAt: parseCreationMarker(db.comment) }))
                    .filter(
                        (db): db is typeof db & { readonly createdAt: Date } =>
                            db.createdAt !== null
                    )
                    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

                const kept = templates.slice(0, keep).map((db) => db.name);
                const dropped: string[] = [];
                for (const db of templates.slice(keep).reverse()) {
                    if (db.connections > 0) continue;
                    const quoted = quoteDbName(db.name);
                    await client.query(`ALTER DATABASE ${quoted} WITH IS_TEMPLATE false`);
                    await client.query(`DROP DATABASE IF EXISTS ${quoted}`);
                    dropped.push(db.name);
                }
                return { dropped, kept };
            } finally {
                await client.query(TEMPLATE_UNLOCK_SQL);
            }
        }
    });
}
