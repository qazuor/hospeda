/**
 * @fileoverview
 * Data migration: 0252-hos-3226-web-theme-system-to-light
 *
 * HOS-3226 (owner decision D-4): stored web themes of `system` become `light`
 * once. `system` was mostly an invented value: `UserSettingsSchema` defaulted
 * `themeWeb` to it on every parse, and the admin screens wrote it back. A user
 * who picks "System" after this runs keeps it.
 *
 * ## What it touches
 *
 * Only `users.settings -> themeWeb`, and only on rows where it is exactly
 * `system`, through `jsonb_set`, so every other key of `settings` is preserved.
 * Rows with only the legacy `darkMode` flag, or with no theme at all, are left
 * alone. Soft-deleted accounts are included, so a restored one does not bring
 * the old value back.
 *
 * ## Idempotency
 *
 * A second run finds no matching row and writes nothing.
 *
 * ## Baseline / dual-write
 *
 * No baseline fixture or test user seeds `settings.themeWeb`, so there is no
 * fixture to update.
 *
 * ## `destructive` flag decision
 *
 * `false`: rewrites one JSONB value and deletes nothing.
 */
import { sql, users } from '@repo/db';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

export const meta = {
    name: '0252-hos-3226-web-theme-system-to-light',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/**
 * Rewrites every stored `settings.themeWeb = 'system'` to `'light'`.
 *
 * @param ctx - Migration context; only `ctx.db` is used.
 * @returns The summary and the number of rewritten accounts.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const rewritten = await ctx.db
        .update(users)
        .set({ settings: sql`jsonb_set(${users.settings}, '{themeWeb}', '"light"'::jsonb)` })
        .where(sql`${users.settings} ->> 'themeWeb' = 'system'`)
        .returning({ id: users.id });

    const usersRewritten = rewritten.length;

    return {
        summary:
            usersRewritten === 0
                ? "No user holds a 'system' web theme; nothing to rewrite."
                : `Set the web theme to 'light' for ${usersRewritten} user(s) holding 'system'.`,
        counts: { usersRewritten }
    };
}
