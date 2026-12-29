/**
 * @fileoverview
 * Data migration: 0263-hos-3690-feedback-widget-flag
 *
 * HOS-3690: creates the row of the first real feature flag, `feedback-widget`
 * (the "report a problem" form), turned on. Nothing changes for anybody: without
 * a row the flag already evaluated as on. With one, an operator can cut it.
 *
 * ## Idempotency
 *
 * Insert-if-absent: a flag that exists is never touched, because an operator may
 * have turned it off or cut it.
 *
 * ## Baseline / dual-write
 *
 * The required seed `featureFlags.seed.ts` creates the same row from the
 * registry. The values are written here by hand: the registry may change, and
 * this migration must not change with it.
 */
import { and, eq, featureFlags, isNull } from '@repo/db';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

export const meta = {
    name: '0263-hos-3690-feedback-widget-flag',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

const FLAG = {
    key: 'feedback-widget',
    description: 'Formulario para reportar un problema, en la web, el panel y la API',
    enabled: true,
    isActive: true
} as const;

/**
 * Creates the flag on an already seeded environment.
 *
 * @param ctx - Migration context; only `ctx.db` is used.
 * @returns The summary and whether the row was created.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const existing = await ctx.db
        .select({ id: featureFlags.id })
        .from(featureFlags)
        .where(and(eq(featureFlags.key, FLAG.key), isNull(featureFlags.deletedAt)))
        .limit(1);
    if (existing.length > 0) {
        return {
            summary: `The ${FLAG.key} flag already exists; left untouched.`,
            counts: { created: 0 }
        };
    }

    const created = await ctx.db
        .insert(featureFlags)
        .values(FLAG)
        .onConflictDoNothing()
        .returning({ id: featureFlags.id });
    return {
        summary: `Created the ${FLAG.key} flag, turned on.`,
        counts: { created: created.length }
    };
}
