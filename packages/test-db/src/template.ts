/**
 * The shared template database: built once per migration hash, under a
 * cluster-wide advisory lock, and never connected to afterwards.
 */
import { z } from 'zod';
import { createDbPackageMigrator } from './db-package-migrator';
import { computeMigrationHash } from './migration-hash';
import {
    BUILDING_SUFFIX,
    buildingTemplatePattern,
    DbPrefixSchema,
    DEFAULT_DB_PREFIX,
    maintenanceUrl,
    PostgresUrlSchema,
    quoteDbName,
    templateDbName,
    templatePattern,
    withDatabase
} from './names';
import { dbPackageDirOf } from './recipe';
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
 * locks are scoped to the database the session is connected to, so every
 * function here connects to `maintenanceUrl(adminUrl)` (always `postgres`),
 * whatever database `adminUrl` names.
 */
export const TEMPLATE_LOCK_SQL = "SELECT pg_advisory_lock(hashtext('hospeda_it_tpl'))";
/** Releases {@link TEMPLATE_LOCK_SQL}. */
export const TEMPLATE_UNLOCK_SQL = "SELECT pg_advisory_unlock(hashtext('hospeda_it_tpl'))";

const TERMINATE_SQL =
    'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()';

/**
 * Runs `work` holding the template lock. The unlock never masks an error from
 * `work`: if both fail, the error from `work` is the one thrown (a dead session
 * releases its advisory locks anyway).
 */
async function withTemplateLock<T>(client: SqlClient, work: () => Promise<T>): Promise<T> {
    await client.query(TEMPLATE_LOCK_SQL);
    let result: T;
    try {
        result = await work();
    } catch (error) {
        await client.query(TEMPLATE_UNLOCK_SQL).catch(() => undefined);
        throw error;
    }
    await client.query(TEMPLATE_UNLOCK_SQL);
    return result;
}

const EnsureTemplateInputSchema = z.object({
    adminUrl: PostgresUrlSchema,
    migrationsDir: z.string().min(1),
    runMigrations: z
        .custom<(dbUrl: string) => Promise<void>>(
            (value) => typeof value === 'function',
            'runMigrations must be a function'
        )
        .optional(),
    env: z
        .custom<Readonly<Record<string, string | undefined>>>(
            (value) => typeof value === 'object' && value !== null
        )
        .optional(),
    prefix: DbPrefixSchema.optional(),
    clientFactory: SqlClientFactorySchema.optional()
});

/** Input for {@link ensureTemplate}. */
export interface EnsureTemplateInput {
    /** Any URL of the cluster; the maintenance DB `postgres` is always used. */
    readonly adminUrl: string;
    /** Absolute path to `packages/db/src/migrations` (keys the template). */
    readonly migrationsDir: string;
    /**
     * Base environment for the recipe's child processes. Default: the current
     * process environment.
     */
    readonly env?: Readonly<Record<string, string | undefined>>;
    /**
     * TEST SEAM ONLY. Replaces the recipe (`createDbPackageMigrator` for the
     * `packages/db` that owns `migrationsDir`). Suites must never pass their own:
     * the template's name is the hash of the recipe, so a different migrator would
     * publish a different database under a name other suites trust.
     */
    readonly runMigrations?: (dbUrl: string) => Promise<void>;
    /** Namespace override (`HOSPEDA_TEST_DB_PREFIX`); default `hospeda_it`. */
    readonly prefix?: string;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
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
        // A build that crashed after sealing left a template, which DROP refuses (42809).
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
}): Promise<void> {
    const { client, templateName } = input;
    const buildingName = `${templateName}${BUILDING_SUFFIX}`;
    const building = quoteDbName(buildingName);

    await client.query(`CREATE DATABASE ${building}`);
    try {
        await input.runMigrations(withDatabase({ url: input.adminUrl, dbName: buildingName }));
        // Close the door BEFORE evicting: a leaked pool that reconnects between the
        // terminate and the rename would make the rename (and every clone) fail.
        await client.query(`ALTER DATABASE ${building} WITH ALLOW_CONNECTIONS false`);
        await client.query(TERMINATE_SQL, [buildingName]);
        await writeCreationMarker(client, building, null);
        // Cloneable by any CREATEDB role; DROP refuses it until unset.
        await client.query(`ALTER DATABASE ${building} WITH IS_TEMPLATE true`);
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
 * Sequence (all on the maintenance DB `postgres`): check (fast path, no lock) →
 * `pg_advisory_lock` → re-check → drop any leftover `__building` DB → create
 * `<name>__building` → run the recipe → `ALLOW_CONNECTIONS false` → terminate
 * leftover sessions → marker comment → `IS_TEMPLATE true` → rename to the final
 * name → `pg_advisory_unlock`. The admin client is always closed before
 * returning, and the template is never connected to after its build.
 *
 * @param input - {@link EnsureTemplateInput}
 * @returns {@link EnsureTemplateOutput}
 * @throws {Error} On invalid input or a failed build (the half-built DB is dropped)
 *
 * @example
 * ```ts
 * const { templateName, created } = await ensureTemplate({ adminUrl, migrationsDir });
 * console.log(created ? `template built: ${templateName}` : `template reused: ${templateName}`);
 * ```
 */
export async function ensureTemplate(input: EnsureTemplateInput): Promise<EnsureTemplateOutput> {
    const parsed = EnsureTemplateInputSchema.parse(input);
    const prefix = parsed.prefix ?? DEFAULT_DB_PREFIX;
    const factory = parsed.clientFactory ?? createPgClient;
    const runMigrations =
        parsed.runMigrations ??
        createDbPackageMigrator({
            dbPackageDir: dbPackageDirOf(parsed.migrationsDir),
            env: parsed.env ?? process.env
        }).runMigrations;
    const { hash8 } = computeMigrationHash({ migrationsDir: parsed.migrationsDir });
    const templateName = templateDbName({ prefix, hash8 });

    return withClient({
        factory,
        url: maintenanceUrl(parsed.adminUrl),
        work: async (client) => {
            if (await databaseExists(client, templateName)) return { templateName, created: false };

            return withTemplateLock(client, async () => {
                // Another process may have built it while this one waited for the lock.
                if (await databaseExists(client, templateName)) {
                    return { templateName, created: false };
                }
                await dropLeftoverBuilds(client, prefix);
                await buildTemplate({
                    client,
                    adminUrl: parsed.adminUrl,
                    templateName,
                    runMigrations
                });
                return { templateName, created: true };
            });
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
    /** Any URL of the cluster; the maintenance DB `postgres` is always used. */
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
 * an unmarked template is left alone. Templates refuse connections
 * (`ALLOW_CONNECTIONS false`), so there is no connection check. Runs under the
 * template lock so it never races a build. A clone that later names a pruned
 * template fails with a message that says so.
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
        url: maintenanceUrl(parsed.adminUrl),
        work: (client) =>
            withTemplateLock(client, async () => {
                const templates = (await listDatabases(client, `${prefix}_tpl_`))
                    .filter((db) => pattern.test(db.name))
                    .map((db) => ({
                        ...db,
                        createdAt: parseCreationMarker(db.comment)?.createdAt ?? null
                    }))
                    .filter(
                        (db): db is typeof db & { readonly createdAt: Date } =>
                            db.createdAt !== null
                    )
                    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

                const kept = templates.slice(0, keep).map((db) => db.name);
                const dropped: string[] = [];
                for (const db of templates.slice(keep).reverse()) {
                    const quoted = quoteDbName(db.name);
                    await client.query(`ALTER DATABASE ${quoted} WITH IS_TEMPLATE false`);
                    await client.query(`DROP DATABASE IF EXISTS ${quoted}`);
                    dropped.push(db.name);
                }
                return { dropped, kept };
            })
    });
}
