/**
 * @fileoverview
 * HOS-3048: grants the venue and experience verify permissions (`venue.verify`,
 * `experience.verify`) to SUPER_ADMIN and ADMIN, mirroring `accommodation.verify`. Run
 * `db:migrate` (0308) first or the new enum values fail with
 * `invalid input value for enum permission_enum`. The baseline
 * (`rolePermissions.seed.ts`) carries the same grants for fresh DBs (dual-write rule).
 */
import { rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Required additive migration metadata. */
export const meta = {
    name: '0230-hos-3048-listing-verify-permissions',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Exact grants paired with structural migration 0308. */
export const GRANTS: Array<{ role: RoleEnum; permission: PermissionEnum }> = [
    RoleEnum.SUPER_ADMIN,
    RoleEnum.ADMIN
].flatMap((role) =>
    [PermissionEnum.VENUE_VERIFY, PermissionEnum.EXPERIENCE_VERIFY].map((permission) => ({
        role,
        permission
    }))
);

/**
 * Inserts the grants without modifying existing assignments.
 *
 * @param ctx - Seed migration context; only `ctx.db` is used.
 * @returns A summary plus the granted / already-present counts.
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const inserted = await ctx.db
        .insert(rolePermission)
        .values(GRANTS)
        .onConflictDoNothing()
        .returning();
    return {
        summary: `Granted ${inserted.length} of ${GRANTS.length} HOS-3048 verify role_permission row(s) (rest already present).`,
        counts: { granted: inserted.length, alreadyPresent: GRANTS.length - inserted.length }
    };
}
