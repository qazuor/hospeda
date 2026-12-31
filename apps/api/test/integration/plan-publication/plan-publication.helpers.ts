import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    billingOptions,
    eq,
    getDb,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    sql
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';

/**
 * Shared fixtures for TEST:V2:9 (route) and TEST:V2:10 (integration with DB) of
 * action 18, publish a plan version (HOS-1436, piece V2.3, AC:V2:6/7).
 */

/** Stable actor ID used by the mock authentication headers and audit assertions. */
export const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
/** Permissions granted to the super admin in publication tests. */
export const SUPER_PERMISSIONS = [
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.MAINTENANCE_MODE_WRITE,
    // HOS-4516: publishing a new price is action 19 too.
    PermissionEnum.BILLING_SET_CYCLE_PRICE
];
/** Permissions granted to the regular admin in rejection tests. */
export const OTHER_PERMISSIONS = [PermissionEnum.ACCESS_PANEL_ADMIN];

/**
 * Builds mock-actor headers read by the API under `HOSPEDA_ALLOW_MOCK_ACTOR`.
 * @param args - Role and permissions assigned to the mock actor.
 * @returns JSON request headers with the mock actor identity and permissions.
 */
export function headers(args: { role: RoleEnum; permissions: PermissionEnum[] }) {
    return {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-admin-token',
        'User-Agent': 'vitest',
        'x-mock-actor-id': ACTOR_ID,
        'x-mock-actor-role': args.role,
        'x-mock-actor-permissions': JSON.stringify(args.permissions)
    };
}

/** Request headers for a super admin allowed to publish plans. */
export const superAdmin = headers({ role: RoleEnum.SUPER_ADMIN, permissions: SUPER_PERMISSIONS });
/** Request headers for an admin without publication permission. */
export const otherAdmin = headers({ role: RoleEnum.ADMIN, permissions: OTHER_PERMISSIONS });

/** Default content shared by preview and publication request bodies. */
export const BASE_CONTENT = {
    rank: 10,
    sellable: true,
    trialDays: 0,
    graceDays: 5,
    allowsPause: true,
    inheritsTouristVip: false,
    entitlements: [] as { key: string }[],
    limits: [] as { key: string; value: number }[]
};

/**
 * Inserts a plan fixture.
 * @param args - Vertical, slug and optional role for the plan.
 * @returns The ID of the inserted plan.
 */
export async function insertPlan(args: {
    vertical: string;
    slug: string;
    role?: string | null;
}): Promise<string> {
    const [row] = await getDb()
        .insert(plans)
        .values({
            vertical: args.vertical,
            slug: args.slug,
            name: `Plan ${args.slug}`,
            role: args.role ?? null,
            // ck_plan_family (0353): an ordinary accommodation plan needs a family.
            family: args.vertical === 'accommodation' && args.role == null ? 'SINGLE' : null
        })
        .returning({ id: plans.id });
    if (!row) throw new Error('no plan');
    return row.id;
}

/**
 * Inserts a version and its effects in one transaction, as extras 041 requires.
 * @param args - Plan version fields and optional entitlements and limits.
 * @returns The ID of the inserted version.
 */
export async function insertVersion(args: {
    planId: string;
    vertical: string;
    rank: number;
    sellable: boolean;
    current: boolean;
    trialDays?: number;
    graceDays?: number;
    allowsPause?: boolean;
    inheritsTouristVip?: boolean;
    entitlements?: { key: string; planQuota?: number | null; trialQuota?: number | null }[];
    limits?: { key: string; value: number }[];
    billingCycles?: string[];
}): Promise<string> {
    return getDb().transaction(async (tx) => {
        const [version] = await tx
            .insert(planVersions)
            .values({
                planId: args.planId,
                vertical: args.vertical,
                rank: args.rank,
                sellable: args.sellable,
                current: args.current,
                trialDays: args.trialDays ?? 0,
                graceDays: args.graceDays ?? 5,
                allowsPause: args.allowsPause ?? true,
                inheritsTouristVip: args.inheritsTouristVip ?? false
            })
            .returning({ id: planVersions.id });
        if (!version) throw new Error('no version');
        if (args.entitlements?.length) {
            await tx.insert(planVersionEntitlements).values(
                args.entitlements.map((item) => ({
                    planVersionId: version.id,
                    key: item.key,
                    planQuota: item.planQuota ?? null,
                    trialQuota: item.trialQuota ?? null
                }))
            );
        }
        if (args.limits?.length) {
            await tx.insert(planVersionLimits).values(
                args.limits.map((item) => ({
                    planVersionId: version.id,
                    key: item.key,
                    value: item.value
                }))
            );
        }
        if (args.billingCycles?.length) {
            await tx.insert(billingOptions).values(
                args.billingCycles.map((cycle) => ({
                    planVersionId: version.id,
                    cycle,
                    amount: FIXTURE_PRICE,
                    currency: 'ARS'
                }))
            );
        }
        return version.id;
    });
}

/**
 * Reads a version's stored entitlements and limits for the trial rule.
 * @param args - ID of the version to inspect.
 * @returns Stored entitlement keys and limit keys.
 */
export async function readVersionEffects(args: { versionId: string }): Promise<{
    entitlements: { key: string }[];
    limits: { key: string }[];
}> {
    const entitlements = await getDb()
        .select({ key: planVersionEntitlements.key })
        .from(planVersionEntitlements)
        .where(eq(planVersionEntitlements.planVersionId, args.versionId));
    const limits = await getDb()
        .select({ key: planVersionLimits.key })
        .from(planVersionLimits)
        .where(eq(planVersionLimits.planVersionId, args.versionId));
    return { entitlements, limits };
}

/** Price every sellable fixture is published with, unless a test sets its own prices. */
export const FIXTURE_PRICE = 150_000;

/** A sellable version needs a price (HOS-4516), so the ones that do not test prices get one. */
function withFixturePrice(content: Record<string, unknown>): Record<string, unknown> {
    if (!content.sellable || 'prices' in content) return content;
    const cycles = Array.isArray(content.cycles) ? content.cycles : ['monthly'];
    return { ...content, prices: cycles.map((cycle) => ({ cycle, amount: FIXTURE_PRICE })) };
}

/**
 * Builds a confirmed publication request body from the default content.
 * @param args - Content fields that override the defaults.
 * @returns The serialized publication request body.
 */
export function publishBody(args: { overrides: Record<string, unknown> }): string {
    return JSON.stringify({
        ...withFixturePrice({ ...BASE_CONTENT, ...args.overrides }),
        confirmed: true
    });
}

/**
 * Builds a preview request body from the default content.
 * @param args - Content fields that override the defaults.
 * @returns The serialized preview request body.
 */
export function previewBody(args: { overrides: Record<string, unknown> }): string {
    return JSON.stringify(withFixturePrice({ ...BASE_CONTENT, ...args.overrides }));
}

/**
 * Builds the publication endpoint URL for a plan.
 * @param args - ID of the plan to publish.
 * @returns The plan's publication endpoint URL.
 */
export const publishUrl = (args: { planId: string }): string =>
    `/api/v1/admin/plan-catalog/plans/${args.planId}/versions`;
/**
 * Builds the preview endpoint URL for a plan.
 * @param args - ID of the plan to preview.
 * @returns The plan's preview endpoint URL.
 */
export const previewUrl = (args: { planId: string }): string =>
    `/api/v1/admin/plan-catalog/plans/${args.planId}/versions/preview`;
/** Endpoint URL for creating a plan. */
export const createPlanUrl = '/api/v1/admin/plan-catalog/plans';

/**
 * Empties the plan catalog between tests.
 * @returns A promise that resolves after the catalog has been truncated.
 */
export async function truncatePlanCatalog(): Promise<void> {
    await getDb().execute(
        sql`TRUNCATE TABLE plan_version_entitlement, plan_version_limit, billing_option, plan_version, plan CASCADE`
    );
}

/**
 * Reads the statements of one versioned migration.
 * @param args - File name of the migration under `packages/db/src/migrations`.
 * @returns Its statements, trimmed, in file order.
 */
function readMigrationStatements(args: { file: string }): string[] {
    const migrationPath = resolve(
        dirname(fileURLToPath(import.meta.url)),
        `../../../../../packages/db/src/migrations/${args.file}`
    );
    return readFileSync(migrationPath, 'utf8')
        .split('--> statement-breakpoint')
        .map((statement) => statement.trim());
}

/** Comment lines a migration statement may start with (the file header). */
const LEADING_COMMENTS = /^(?:--[^\n]*\n)*/;

/** The `plan` columns 0144 inserts, without `family` (which 0144 predates). */
const PLAN_INSERT_COLUMNS = '"id", "vertical", "slug", "name", "pricing_order", "role"';

/**
 * Rewrites the 0144 `plan` INSERT so it carries the family the CHECK (0353)
 * requires: `SINGLE` on the three ordinary accommodation plans, `NULL` on every
 * other plan. It cannot be fixed with an UPDATE afterwards — the immutability
 * trigger of extras 080 rejects it — so the value travels inside the INSERT.
 * @param statement - The 0144 `INSERT INTO "plan" ... VALUES ...;` statement.
 * @returns The same rows replayed through a `SELECT` that computes `family`.
 */
function restorePlanFamily(statement: string): string {
    const body = statement.replace(LEADING_COMMENTS, '');
    const prefix = `INSERT INTO "plan" (${PLAN_INSERT_COLUMNS}) VALUES`;
    if (!body.startsWith(prefix)) {
        throw new Error(`restore: unexpected plan INSERT shape: ${body.slice(0, 60)}`);
    }
    const tuples = body.slice(prefix.length).replace(/;\s*$/, '');
    return (
        `INSERT INTO "plan" (${PLAN_INSERT_COLUMNS}, "family") ` +
        `SELECT "id"::uuid, "vertical", "slug", "name", "pricing_order", "role", ` +
        `CASE WHEN "vertical" = 'accommodation' AND "role" IS NULL THEN 'SINGLE' ELSE NULL END ` +
        `FROM (VALUES${tuples}) AS t(${PLAN_INSERT_COLUMNS})`
    );
}

/**
 * Restores the production catalog after these suites truncate it for isolated
 * fixtures, so later integration suites see the catalog seeded by migration 0144
 * and the plan prices seeded by migration 0176, plus the FAQ draft grants of 0202. Only the `billing_option`
 * statements of 0176 are replayed: the TRUNCATE below does not touch the
 * add-on tables, so their rows are left as they are.
 * @returns A promise that resolves after every migration statement has run.
 */
export async function restoreProductionPlanCatalog(): Promise<void> {
    const statements = [
        ...readMigrationStatements({ file: '0144_production_plan_catalog.sql' }).map((statement) =>
            statement.replace(LEADING_COMMENTS, '').startsWith('INSERT INTO "plan"')
                ? restorePlanFamily(statement)
                : statement
        ),
        ...readMigrationStatements({ file: '0176_production_catalog_prices_addons.sql' }).filter(
            (statement) =>
                statement.replace(LEADING_COMMENTS, '').startsWith('INSERT INTO "billing_option"')
        ),
        // HOS-2105: 0202 adds the FAQ draft grants to the 0144 versions. Replaying them
        // here keeps the restored catalog equal to the migrated one; catalog_key is not
        // truncated, so only the child rows are replayed.
        ...readMigrationStatements({ file: '0202_hos_2105_faq_draft_catalog.sql' }).filter(
            (statement) => {
                const body = statement.replace(LEADING_COMMENTS, '');
                return (
                    body.startsWith('INSERT INTO "plan_version_entitlement"') ||
                    body.startsWith('INSERT INTO "plan_version_limit"')
                );
            }
        )
    ];

    await getDb().transaction(async (tx) => {
        await tx.execute(
            sql`TRUNCATE TABLE plan_version_entitlement, plan_version_limit, billing_option, plan_version, plan CASCADE`
        );
        for (const statement of statements) {
            if (statement) await tx.execute(sql.raw(statement));
        }
    });
}
