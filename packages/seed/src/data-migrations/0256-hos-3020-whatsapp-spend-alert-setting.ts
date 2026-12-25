/**
 * @fileoverview
 * Data migration: 0256-hos-3020-whatsapp-spend-alert-setting
 *
 * HOS-3020: creates the `whatsapp.spendAlert` platform setting with the owner's
 * thresholds (USD 5, 10 and 50 per month, decided 2026-12-17). Prices per Meta
 * category are left EMPTY on purpose: the owner loads them from Meta's rate card
 * in the admin, and until then any billable message raises its own alert.
 * Recipients are empty, so the alert goes to the operations mailboxes.
 *
 * ## Idempotency
 *
 * Insert-if-absent: a value the owner saved is never overwritten.
 *
 * ## Baseline / dual-write
 *
 * The required seed `whatsappSpendAlert.seed.ts` calls the same function.
 */
import { type DrizzleClient, platformSettings, SYSTEM_USER_ID } from '@repo/db';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

export const meta = {
    name: '0256-hos-3020-whatsapp-spend-alert-setting',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** The initial setting. Money is micro-USD (1 USD = 1,000,000). */
export const INITIAL_WHATSAPP_SPEND_ALERT = {
    thresholdsMicroUsd: [5_000_000, 10_000_000, 50_000_000],
    pricesMicroUsd: {},
    recipients: []
};

/**
 * Inserts the setting when it does not exist.
 *
 * @param input.db - Database or transaction.
 * @returns `true` when the row was created.
 */
export async function ensureWhatsAppSpendAlertSetting({
    db
}: {
    readonly db: DrizzleClient;
}): Promise<boolean> {
    const rows = await db
        .insert(platformSettings)
        .values({
            key: 'whatsapp.spendAlert',
            value: INITIAL_WHATSAPP_SPEND_ALERT,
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
    const created = await ensureWhatsAppSpendAlertSetting({ db: ctx.db });
    return {
        summary: created
            ? 'Created the whatsapp.spendAlert setting (thresholds USD 5, 10, 50).'
            : 'The whatsapp.spendAlert setting already exists; left untouched.',
        counts: { created: created ? 1 : 0 }
    };
}
