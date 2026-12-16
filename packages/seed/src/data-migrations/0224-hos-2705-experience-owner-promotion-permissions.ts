/**
 * @fileoverview
 * Data migration: 0224-hos-2705-experience-owner-promotion-permissions
 *
 * Gives the `EXPERIENCE_OWNER` role the six own-scoped owner-promotion permissions that
 * `HOST` and `VENUE_OWNER` already hold (HOS-2705). The baseline
 * (`src/required/rolePermissions.seed.ts`) carries the same six, so a fresh database and
 * an already-seeded one end in the same state (dual-write rule).
 *
 * The permissions only gate the experience promotion routes. Whether the owner's plan
 * includes promotions is the `create_promotions` entitlement, resolved by the
 * listing-access pipeline: a role never decides (G6).
 *
 * Idempotent: `onConflictDoNothing()` on the `(role, permission)` key.
 */
import { rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration. */
export const meta = {
    name: '0224-hos-2705-experience-owner-promotion-permissions',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** The exact grants, the same six `HOST` and `VENUE_OWNER` hold. */
export const GRANTS: Array<{ role: RoleEnum; permission: PermissionEnum }> = [
    PermissionEnum.OWNER_PROMOTION_CREATE,
    PermissionEnum.OWNER_PROMOTION_VIEW_OWN,
    PermissionEnum.OWNER_PROMOTION_UPDATE_OWN,
    PermissionEnum.OWNER_PROMOTION_SOFT_DELETE_OWN,
    PermissionEnum.OWNER_PROMOTION_RESTORE_OWN,
    PermissionEnum.OWNER_PROMOTION_UPDATE_VISIBILITY_OWN
].map((permission) => ({ role: RoleEnum.EXPERIENCE_OWNER, permission }));

/**
 * Grants the six own-scoped owner-promotion permissions to `EXPERIENCE_OWNER`, never overwriting.
 *
 * @param ctx - Transaction-scoped migration context.
 * @returns How many role_permission rows were granted and how many already existed.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const inserted = await ctx.db
        .insert(rolePermission)
        .values(GRANTS)
        .onConflictDoNothing()
        .returning();
    return {
        summary: `Granted ${inserted.length} of ${GRANTS.length} owner-promotion role_permission row(s) to EXPERIENCE_OWNER (rest already present).`,
        counts: { granted: inserted.length, alreadyPresent: GRANTS.length - inserted.length }
    };
}
