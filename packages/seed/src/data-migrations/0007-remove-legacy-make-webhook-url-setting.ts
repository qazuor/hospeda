/**
 * @fileoverview
 * Data migration: 0007-remove-legacy-make-webhook-url-setting
 *
 * HOS-3635: this migration removed the legacy `make_webhook_url` row from
 * `social_settings`.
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
    name: '0007-remove-legacy-make-webhook-url-setting',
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
            'No-op: this migration removed a row of the social publishing settings, now retired (HOS-3635).',
        counts: { deleted: 0 }
    };
}
