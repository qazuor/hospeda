/**
 * @fileoverview
 * Data migration: 0252-hos-354-account-act-as-permissions
 *
 * HOS-354 grants the three permissions of "entering another account" to
 * SUPER_ADMIN only. `account.actAs` and `account.actAs.create` can later be
 * assigned to any user by hand; `account.actAs.manage` cannot.
 *
 * Run `db:migrate` first or the new enum values fail with `invalid input value
 * for enum permission_enum`. The baseline (`rolePermissions.seed.ts`) carries
 * the same grants for fresh DBs (HOS-25 dual-write).
 *
 * Additive and idempotent: `ON CONFLICT DO NOTHING` on the composite primary key.
 */
import { rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Required additive migration metadata. */
export const meta = {
    name: '0252-hos-354-account-act-as-permissions',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Exact grants, SUPER_ADMIN only. */
export const GRANTS: ReadonlyArray<{
    readonly role: RoleEnum;
    readonly permission: PermissionEnum;
}> = [
    { role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.ACCOUNT_ACT_AS },
    { role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.ACCOUNT_ACT_AS_CREATE },
    { role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.ACCOUNT_ACT_AS_MANAGE }
];

/**
 * Inserts the grants without modifying existing assignments.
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
        summary: `Granted ${inserted.length} of ${GRANTS.length} HOS-354 account.actAs role_permission row(s) (rest already present).`,
        counts: { granted: inserted.length, alreadyPresent: GRANTS.length - inserted.length }
    };
}
