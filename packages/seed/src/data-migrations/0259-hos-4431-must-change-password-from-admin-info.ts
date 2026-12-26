/**
 * @fileoverview
 * Data migration: 0259-hos-4431-must-change-password-from-admin-info
 *
 * HOS-4431: two flags said "this account must change its password". The admin
 * panel read `users.admin_info ->> 'passwordChangeRequired'`; the API reads the
 * `users.must_change_password` column. The column is now the one that rules, so
 * an account that only carries the old flag gets the column turned on.
 *
 * ## What it touches
 *
 * Only `users.must_change_password`, and only on rows where the old flag is
 * `true` and the column is still `false`. The old flag stays as it is: both are
 * cleared together when the person changes the password. Soft-deleted accounts
 * are included, so a restored one is still asked.
 *
 * ## Idempotency
 *
 * A second run finds no matching row and writes nothing.
 *
 * ## Baseline / dual-write
 *
 * `utils/superAdminLoader.ts` turns both flags on when it creates the super
 * admin, the only seeded account that carries the old one.
 *
 * ## `destructive` flag decision
 *
 * `false`: turns one boolean on and deletes nothing.
 */
import { and, eq, sql, users } from '@repo/db';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

export const meta = {
    name: '0259-hos-4431-must-change-password-from-admin-info',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/**
 * Turns `must_change_password` on for every account that only carries the old
 * `adminInfo.passwordChangeRequired` flag.
 *
 * @param ctx - Migration context; only `ctx.db` is used.
 * @returns The summary and the number of accounts changed.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const flagged = await ctx.db
        .update(users)
        .set({ mustChangePassword: true })
        .where(
            and(
                eq(users.mustChangePassword, false),
                sql`${users.adminInfo} ->> 'passwordChangeRequired' = 'true'`
            )
        )
        .returning({ id: users.id });

    const usersFlagged = flagged.length;

    return {
        summary:
            usersFlagged === 0
                ? 'No account carries only the old password flag; nothing to change.'
                : `Turned must_change_password on for ${usersFlagged} account(s) with the old flag.`,
        counts: { usersFlagged }
    };
}
