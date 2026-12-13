/**
 * @file rules-db.ts
 * @description The `packages/db` scanners of `check:package-scanners` (HOS-2808 T-7.4):
 * single-writer rules, model registration, and the shape of hand-checked migrations. Each
 * rule keeps the header of the vitest file it replaces, including what it cannot see.
 */

import { checkText, type ScannerRule, scanFloor } from './core.js';

const DB = 'packages/db/src';
const DBT = 'packages/db/test';
const MIGRATIONS = `${DB}/migrations`;

/** `last_swept_at` has one writer: `stampSweptRow` (and the structural migration). */
const lastSweptAtWriter: ScannerRule = {
    id: 'last-swept-at-writer',
    origin: `${DBT}/last-swept-at-writer.guard.test.ts`,
    check: ({ tree }) => {
        const files = tree.walk({ dir: DB }).filter((path) => /\.(ts|sql)$/.test(path));
        return [
            ...scanFloor({ label: DB, files }),
            ...files
                .map((path) => path.slice(DB.length + 1))
                .filter(
                    (name) =>
                        name !== 'models/reconciliation-sweep-run/reconciliation-sweep-run.model.ts'
                )
                .filter((name) => !name.startsWith('migrations/'))
                .filter((name) => {
                    const content = tree.read(`${DB}/${name}`);
                    const drizzleWrite = /\.(?:set|values)\s*\(\s*\{[^}]*\blastSweptAt\b/s.test(
                        content
                    );
                    const rawWrite = name.endsWith('.sql')
                        ? /\blast_swept_at\b/i.test(content)
                        : /\bsql\s*`[^`]*\blast_swept_at\b/s.test(content);
                    return drizzleWrite || rawWrite;
                })
                .map((name) => `${DB}/${name}: writes last_swept_at outside stampSweptRow`)
        ];
    }
};

/** TEST:2.3:1 AC:2:6 venue business-lines backfill covers the fixed enum values and has an ELSE. */
const businessLinesBackfill: ScannerRule = {
    id: 'business-lines-backfill',
    origin: `${DBT}/migrations/business-lines-backfill.test.ts`,
    check: ({ tree }) => {
        const file = `${MIGRATIONS}/0191_confused_violations.sql`;
        const backfill =
            tree
                .read(file)
                .match(
                    /UPDATE "venues" SET "business_lines" = CASE "type"::text([\s\S]*?)END;/
                )?.[0] ?? '';
        const types = [
            'RESTAURANT',
            'CAFE',
            'PARRILLA',
            'HELADERIA',
            'PANADERIA',
            'ROTISERIA',
            'FOOD_TRUCK',
            'BAR',
            'CERVECERIA',
            'PUB',
            'BOLICHE'
        ];
        return checkText({
            label: `${file} backfill`,
            text: backfill,
            present: [
                ...types.map((type) => `WHEN '${type}'`),
                "ELSE ARRAY['food']::text[]",
                'type"::text'
            ],
            absent: [/\bWHERE\b|deleted_at/]
        });
    }
};

/**
 * HOS-598, widened by HOS-701: every model's `getTableName()` returns the same identifier
 * as the Drizzle table it was constructed with, because `db.query[getTableName()]` is
 * looked up by that string against the schema barrel's export names. Scope: every class
 * named `<PascalCase>Model` extending `BaseModelImpl` under `src/models`; at least 100.
 */
const modelTableNameRegistration: ScannerRule = {
    id: 'model-table-name-registration',
    origin: `${DBT}/models/relation-model-table-name-registration.guard.test.ts`,
    check: ({ tree }) => {
        const models = tree
            .walk({ dir: `${DB}/models` })
            .filter((path) => path.endsWith('.model.ts'))
            .map((path) => ({ path, source: tree.read(path) }))
            .map(({ path, source }) => ({
                path,
                source,
                className: source.match(/export class (\w+Model) extends BaseModelImpl/)?.[1]
            }))
            .filter((model) => model.className !== undefined);
        const out: string[] =
            models.length >= 100 ? [] : [`found ${models.length} model(s), expected >= 100`];
        for (const { path, source, className } of models) {
            const table = source.match(
                /protected(?: override)? table\s*=\s*([A-Za-z0-9_]+)\s*;/
            )?.[1];
            const registered = source.match(
                /getTableName\(\):\s*string\s*\{\s*return\s*'([^']+)'\s*;/
            )?.[1];
            if (table === undefined)
                out.push(`${className} (${path}) has no "protected table = <identifier>;" field`);
            else if (registered === undefined)
                out.push(`${className} (${path}) has no getTableName() override`);
            else if (registered !== table) {
                out.push(
                    `${className} (${path}): getTableName() returns '${registered}' but the table field is '${table}' (HOS-598); return '${table}'`
                );
            }
        }
        return out;
    }
};

/** The Drizzle and raw-SQL spellings of a mutation of `location_exception_event`. */
export const LOCATION_EVENT_MUTATIONS: readonly RegExp[] = [
    /\.(?:update|delete)\s*\(\s*locationExceptionEvents\b/,
    /\bUPDATE\s+"?location_exception_event"?\b/i,
    /\bDELETE\s+FROM\s+"?location_exception_event"?\b/i,
    /\bTRUNCATE\b[^;`]*\blocation_exception_event\b/i
];

/**
 * `location_exception_event` is the audit trail of the location exceptions (HOS-2192). It
 * is append-only: the only write is an INSERT, in the model. Scans `packages/db/src`,
 * `packages/service-core/src` and `apps/api/src`, migrations excluded.
 */
const locationExceptionEventsAppendOnly: ScannerRule = {
    id: 'location-exception-events-append-only',
    origin: `${DBT}/location-exception-events-append-only.guard.test.ts`,
    check: ({ tree }) => {
        const out: string[] = [];
        for (const root of [DB, 'packages/service-core/src', 'apps/api/src']) {
            const files = tree.walk({ dir: root }).filter((path) => /\.(ts|tsx)$/.test(path));
            out.push(...scanFloor({ label: root, files }));
            for (const path of files) {
                if (path.slice(root.length + 1).startsWith('migrations/')) continue;
                const content = tree.read(path);
                if (LOCATION_EVENT_MUTATIONS.some((pattern) => pattern.test(content))) {
                    out.push(`${path}: updates or deletes location_exception_event`);
                }
            }
        }
        const model = `${DB}/models/listing/listing-location-exception.model.ts`;
        if (!/\.insert\(locationExceptionEvents\)/.test(tree.read(model))) {
            out.push(
                `${model}: no longer inserts locationExceptionEvents, so the scan looks at the wrong code`
            );
        }
        return out;
    }
};

/** A raw or Drizzle write of `publication_status`. */
export function writesPublicationStatus(content: string): boolean {
    return (
        /\bSET\s+publication_status\b/i.test(content) ||
        /\.set\s*\(\s*\{[^}]*\bpublicationStatus\b/s.test(content)
    );
}

/**
 * HOS-1810: `publication_status` has ONE writer, `listingPublicationModel.setPublicationStatus`,
 * which carries the one-address conflict check. A second writer would skip it.
 */
const listingPublicationSingleWriter: ScannerRule = {
    id: 'listing-publication-single-writer',
    origin: `${DBT}/models/listing-publication-single-writer.guard.test.ts`,
    check: ({ tree }) => {
        const out: string[] = [];
        for (const dir of [
            DB,
            'packages/service-core/src',
            'packages/verticals/src',
            'apps/api/src'
        ]) {
            const files = tree
                .walk({ dir, skipDir: (name) => name === 'migrations' })
                .filter((path) => path.endsWith('.ts'));
            out.push(...scanFloor({ label: dir, files }));
            for (const path of files) {
                if (path === `${DB}/models/listing/listing-publication.model.ts`) continue;
                if (writesPublicationStatus(tree.read(path)))
                    out.push(`${path}: writes publication_status outside setPublicationStatus`);
            }
        }
        return out;
    }
};

/** A real import/export-from statement naming a `.dbschema` module (prose does not match). */
export const DBSCHEMA_IMPORT =
    /^\s*(?:import|export)\b[^;]*?from\s+['"][^'"]*\.dbschema(?:\.[jt]s)?['"]/m;

/**
 * HOS-1054: `src/utils/` must not import a dbschema. A dbschema runs `pgTable()` and
 * `relations()` at module load, so every suite mocking `drizzle-orm` wholesale fails on
 * import, pointing at an unrelated schema. It does NOT follow transitive imports.
 */
const dbUtilsBarrelSchemaFree: ScannerRule = {
    id: 'db-utils-barrel-stays-schema-free',
    origin: `${DBT}/db-utils-barrel-stays-schema-free.test.ts`,
    check: ({ tree }) => {
        const dir = `${DB}/utils`;
        const files = tree
            .walk({ dir, shallow: true })
            .filter((path) => path.endsWith('.ts') && !path.endsWith('.test.ts'));
        const out: string[] =
            files.length > 5 ? [] : [`${dir}: only ${files.length} module(s), expected > 5`];
        if (!files.includes(`${dir}/index.ts`)) out.push(`${dir}/index.ts: missing`);
        for (const file of files) {
            const offending = tree.read(file).match(DBSCHEMA_IMPORT)?.[0]?.trim();
            if (offending)
                out.push(`${file} imports a dbschema (${offending}); put it under src/models/`);
        }
        return out;
    }
};

/** A migration's statements, `--` comment lines dropped. */
function migrationStatements(text: string): string {
    return text
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('--'))
        .join('\n');
}

const DESTRUCTIVE =
    /DROP\s+(TABLE|COLUMN|INDEX|CONSTRAINT|TYPE)|ALTER\s+TABLE\s+\S+\s+DROP\s+COLUMN/i;

/**
 * HOS-2336 partner types catalog (0237), EXPAND step: it only adds the catalog table and
 * the nullable `partners.type_id` FK and relaxes `partners.type`; removing the legacy enum
 * column ships one release later (HOS-433).
 */
const hos2336ExpandOnly: ScannerRule = {
    id: 'hos2336-expand-only',
    origin: `${DBT}/migrations/hos2336-expand-only.test.ts`,
    check: ({ tree }) => {
        const file = `${MIGRATIONS}/0237_hos2336_partner_types_catalog.sql`;
        return checkText({
            label: file,
            text: migrationStatements(tree.read(file)),
            present: [
                'ALTER TABLE "partners" ALTER COLUMN "type" DROP NOT NULL',
                'ALTER TABLE "partners" ADD COLUMN "type_id" uuid;',
                /"partners_type_id_partner_types_id_fk"[^;]*REFERENCES "public"\."partner_types"\("id"\) ON DELETE restrict/,
                'CREATE INDEX "partners_typeId_idx" ON "partners"',
                'CREATE TABLE "partner_types"',
                'CONSTRAINT "partner_types_slug_unique" UNIQUE("slug")',
                ...['view', 'create', 'update', 'delete', 'restore'].map(
                    (action) =>
                        `ALTER TYPE "public"."permission_enum" ADD VALUE 'partnerType.${action}'`
                )
            ],
            absent: [
                DESTRUCTIVE,
                /"partners_type_idx"/,
                /partner_type_enum/,
                /"type_id" uuid NOT NULL/
            ]
        });
    }
};

/**
 * HOS-919 provider trade categories (0229), EXPAND step: it only adds the catalog and
 * relaxes `host_trades.category`; dropping the legacy single category ships one release
 * later. Pins that nothing is dropped and that the join's delete rules survived generation.
 */
const hos919ExpandOnly: ScannerRule = {
    id: 'hos919-expand-only',
    origin: `${DBT}/migrations/hos919-expand-only.test.ts`,
    check: ({ tree }) => {
        const file = `${MIGRATIONS}/0229_hos919_provider_trade_categories.sql`;
        return checkText({
            label: file,
            text: migrationStatements(tree.read(file)),
            present: [
                'ALTER TABLE "host_trades" ALTER COLUMN "category" DROP NOT NULL',
                'ALTER TABLE "alliance_leads" ADD COLUMN "category_slugs" text[];',
                ...[
                    'host_trade_category_groups',
                    'host_trade_categories',
                    'r_host_trade_category'
                ].map((table) => `CREATE TABLE "${table}"`),
                /"r_host_trade_category_category_id_host_trade_categories_id_fk"[^;]*ON DELETE restrict/,
                /"r_host_trade_category_host_trade_id_host_trades_id_fk"[^;]*ON DELETE cascade/,
                /"host_trade_categories_group_id_host_trade_category_groups_id_fk"[^;]*ON DELETE restrict/,
                ...['view', 'create', 'update', 'delete', 'restore'].map(
                    (action) =>
                        `ALTER TYPE "public"."permission_enum" ADD VALUE 'hostTradeCategory.${action}'`
                )
            ],
            absent: [
                DESTRUCTIVE,
                /"hostTrades_(destinationId_)?category_idx"/,
                /host_trade_category_enum/
            ]
        });
    }
};

/**
 * HOS-296 `user_role` backfill (0069): the baseline USER grant excludes the reserved SYSTEM
 * account (declaratively, by role), the scalar copy covers every account, both are
 * idempotent on `(user_id, role)`, and both run before `users.role` is dropped. Comment
 * lines are dropped first, keeping `--> statement-breakpoint`.
 */
const hos296RoleBackfill: ScannerRule = {
    id: 'hos296-role-backfill',
    origin: `${DBT}/migrations/hos296-role-backfill.test.ts`,
    check: ({ tree }) => {
        const file = `${MIGRATIONS}/0069_mushy_captain_america.sql`;
        const sql = tree
            .read(file)
            .split('\n')
            .filter((line) => {
                const trimmed = line.trimStart();
                return !trimmed.startsWith('--') || trimmed.startsWith('--> statement-breakpoint');
            })
            .join('\n');
        const statements = sql
            .split('--> statement-breakpoint')
            .map((statement) => statement.trim())
            .filter((statement) => statement.length > 0);
        const baseline = statements.find((s) => s.includes("'migrated_baseline_user'"));
        const scalar = statements.find((s) => s.includes("'migrated_from_users_role'"));
        if (baseline === undefined || scalar === undefined)
            return [`${file}: a backfill statement is gone`];
        const conflict = 'ON CONFLICT ("user_id", "role") DO NOTHING';
        const out = [
            ...checkText({
                label: `${file} baseline`,
                text: baseline,
                present: ['WHERE "role" <> \'SYSTEM\'::"role_enum"', conflict],
                absent: ['a0000000-0000-4000-8000-000000000001']
            }),
            ...checkText({
                label: `${file} scalar copy`,
                text: scalar,
                present: [conflict],
                absent: ['WHERE']
            })
        ];
        const dropIndex = sql.indexOf('ALTER TABLE "users" DROP COLUMN "role"');
        const firstBackfill = Math.max(
            sql.indexOf("'migrated_baseline_user'"),
            sql.indexOf("'migrated_from_users_role'")
        );
        if (dropIndex < 0 || dropIndex <= firstBackfill)
            out.push(`${file}: users.role must be dropped after both backfills`);
        return out;
    }
};

/** The packages/db scanners. */
export const DB_RULES: readonly ScannerRule[] = [
    lastSweptAtWriter,
    businessLinesBackfill,
    modelTableNameRegistration,
    locationExceptionEventsAppendOnly,
    listingPublicationSingleWriter,
    dbUtilsBarrelSchemaFree,
    hos2336ExpandOnly,
    hos919ExpandOnly,
    hos296RoleBackfill
];
