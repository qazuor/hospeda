/**
 * @fileoverview
 * Data migration: 0258-hos-3250-proposal-defaults-setting
 *
 * HOS-3250: creates the `commercial.proposalDefaults` platform setting with the
 * default validity and the general conditions the owner gave on 2026-12-26.
 *
 * ## Idempotency
 *
 * Insert-if-absent: a text edited in production is never overwritten.
 *
 * ## Baseline / dual-write
 *
 * The required seed (`required/index.ts`) calls the same function.
 */
import { type DrizzleClient, platformSettings, SYSTEM_USER_ID } from '@repo/db';
import { COMMERCIAL_PROPOSAL_DEFAULTS } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

export const meta = {
    name: '0258-hos-3250-proposal-defaults-setting',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/**
 * Inserts the setting when it does not exist.
 *
 * @param input.db - Database or transaction.
 * @returns `true` when the row was created.
 */
export async function ensureProposalDefaultsSetting({
    db
}: {
    readonly db: DrizzleClient;
}): Promise<boolean> {
    const rows = await db
        .insert(platformSettings)
        .values({
            key: 'commercial.proposalDefaults',
            value: COMMERCIAL_PROPOSAL_DEFAULTS,
            updatedBy: SYSTEM_USER_ID
        })
        .onConflictDoNothing({ target: platformSettings.key })
        .returning({ key: platformSettings.key });
    return rows.length > 0;
}

/**
 * Creates the setting on an already seeded environment.
 *
 * @param ctx - Migration context; only `ctx.db` is used.
 * @returns The summary and whether a row was inserted.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const created = await ensureProposalDefaultsSetting({ db: ctx.db });
    return {
        summary: created
            ? 'Created the commercial.proposalDefaults setting.'
            : 'The commercial.proposalDefaults setting already exists; left untouched.',
        counts: { created: created ? 1 : 0 }
    };
}
