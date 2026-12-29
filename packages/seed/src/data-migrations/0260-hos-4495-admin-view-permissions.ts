/**
 * @fileoverview
 * Data migration: 0260-hos-4495-admin-view-permissions
 *
 * HOS-4495 grants ADMIN the six `_VIEW` permissions behind the admin lists it
 * already manages: `AMENITY_VIEW`, `FEATURE_VIEW`, `ATTRACTION_VIEW`,
 * `POINT_OF_INTEREST_VIEW`, `EVENT_LOCATION_VIEW` and `POST_SPONSOR_VIEW`.
 * Measured on staging: no role held them and ADMIN got 403 on those lists.
 *
 * SUPER_ADMIN is untouched: the role bypasses `role_permission` entirely
 * (actor short-circuit). No other role gains anything.
 *
 * Run `db:migrate` first only if a newer enum value were required — all six
 * permissions already exist in `permission_enum`, so no schema migration is
 * needed. The baseline (`rolePermissions.seed.ts`) carries the same grants for
 * fresh DBs (HOS-25 dual-write).
 *
 * Additive and idempotent: `ON CONFLICT DO NOTHING` on the composite primary key.
 */
import { rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Required additive migration metadata. */
export const meta = {
    name: '0260-hos-4495-admin-view-permissions',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Exact grants, ADMIN only. */
export const GRANTS: ReadonlyArray<{
    readonly role: RoleEnum;
    readonly permission: PermissionEnum;
}> = [
    { role: RoleEnum.ADMIN, permission: PermissionEnum.AMENITY_VIEW },
    { role: RoleEnum.ADMIN, permission: PermissionEnum.FEATURE_VIEW },
    { role: RoleEnum.ADMIN, permission: PermissionEnum.ATTRACTION_VIEW },
    { role: RoleEnum.ADMIN, permission: PermissionEnum.POINT_OF_INTEREST_VIEW },
    { role: RoleEnum.ADMIN, permission: PermissionEnum.EVENT_LOCATION_VIEW },
    { role: RoleEnum.ADMIN, permission: PermissionEnum.POST_SPONSOR_VIEW }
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
        summary: `Granted ${inserted.length} of ${GRANTS.length} HOS-4495 admin view role_permission row(s) (rest already present).`,
        counts: { granted: inserted.length, alreadyPresent: GRANTS.length - inserted.length }
    };
}
