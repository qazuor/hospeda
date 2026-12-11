/**
 * @fileoverview
 * Data migration: 0216-hos-2766-super-admin-user-block-privileged
 *
 * HOS-2766 (owner decision D-10) grants `user.block.privileged` to SUPER_ADMIN
 * only. Banning or unbanning an account that can itself block users (it holds
 * `user.block` or `user.block.privileged`) needs this permission on top of
 * `user.block`, so ADMIN can ban plain users but not another ADMIN or a
 * SUPER_ADMIN.
 *
 * Run `db:migrate` (structural migration 0290) first or the new enum value
 * fails with `invalid input value for enum permission_enum`. The baseline
 * (`rolePermissions.seed.ts`) carries the same grant for fresh DBs (HOS-25
 * dual-write).
 *
 * Additive and idempotent: `ON CONFLICT DO NOTHING` on the composite primary
 * key, so a re-run or a DB that already has the row inserts nothing.
 */
import { rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Required additive migration metadata. */
export const meta = {
    name: '0216-hos-2766-super-admin-user-block-privileged',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Exact grant paired with structural migration 0290 (SUPER_ADMIN only). */
export const GRANTS: ReadonlyArray<{
    readonly role: RoleEnum;
    readonly permission: PermissionEnum;
}> = [{ role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.USER_BLOCK_PRIVILEGED }];

/**
 * Inserts the grant without modifying existing assignments.
 *
 * @param ctx - Seed migration context; only `ctx.db` is used.
 * @returns A summary plus the granted / already-present counts.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const inserted = await ctx.db
        .insert(rolePermission)
        .values([...GRANTS])
        .onConflictDoNothing()
        .returning();
    return {
        summary: `Granted ${inserted.length} of ${GRANTS.length} HOS-2766 SUPER_ADMIN-only user.block.privileged role_permission row(s) (rest already present).`,
        counts: { granted: inserted.length, alreadyPresent: GRANTS.length - inserted.length }
    };
}
