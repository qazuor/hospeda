/**
 * @fileoverview
 * Data migration: 0008-social-catalog-expansion
 *
 * HOS-3635: this migration expanded the catalog of the social publishing
 * module (campaigns, batches, audiences, footers and hashtags).
 * That module was retired, so there is nothing left to do and its code can be
 * deleted. The file is kept (not deleted) because the `seed_migrations` ledger
 * of live environments references it by name; `up` is a documented no-op.
 *
 * ## `destructive` flag decision
 *
 * `false` — it does nothing.
 */
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

export const meta = {
    name: '0008-social-catalog-expansion',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/**
 * No-op: the social publishing module was retired (HOS-3635).
 *
 * @param _ctx - Unused migration context.
 * @returns A result stating that nothing was done.
 */
export async function up(_ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    return {
        summary:
            'No-op: this migration expanded the social publishing catalog, now retired (HOS-3635).',
        counts: { created: 0 }
    };
}
