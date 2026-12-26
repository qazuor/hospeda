/**
 * @fileoverview HOS-3250 grants the commercial proposals permission
 * (`commercialProposal.manage`) to SUPER_ADMIN only. Run `db:migrate` (0335)
 * first or the new enum value fails with
 * `invalid input value for enum permission_enum`. The baseline
 * (`rolePermissions.seed.ts`) carries the same grant for fresh DBs.
 *
 * Not added to `SUPER_ADMIN_EXCLUSIVE_PERMISSIONS`: it is granted to SUPER_ADMIN
 * by the seed, but it is not locked, so it can be assigned to any role or user
 * (decision P16, same precedent as HOS-3216).
 */
import { rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Required additive migration metadata. */
export const meta = {
    name: '0257-hos-3250-commercial-proposal-permission',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Exact grant paired with structural migration 0335 (SUPER_ADMIN only). */
export const GRANTS: Array<{ role: RoleEnum; permission: PermissionEnum }> = [
    { role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE }
];

/** Inserts the grant without modifying existing assignments. */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const inserted = await ctx.db
        .insert(rolePermission)
        .values(GRANTS)
        .onConflictDoNothing()
        .returning();
    return {
        summary: `Granted ${inserted.length} of ${GRANTS.length} HOS-3250 SUPER_ADMIN-only role_permission row(s) (rest already present).`,
        counts: { granted: inserted.length, alreadyPresent: GRANTS.length - inserted.length }
    };
}
