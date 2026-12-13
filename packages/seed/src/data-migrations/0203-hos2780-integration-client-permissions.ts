/**
 * @fileoverview HOS-2780 grants the outbound integration client permissions
 * (`integrationClient.view`, `integrationClient.manage`) to SUPER_ADMIN and ADMIN
 * only. Run `db:migrate` (0267) first or the new enum values fail with
 * `invalid input value for enum permission_enum`. The baseline
 * (`rolePermissions.seed.ts`) carries the same grants for fresh DBs.
 */
import { rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Required additive migration metadata. */
export const meta = {
    name: '0203-hos2780-integration-client-permissions',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

const INTEGRATION_CLIENT_PERMISSIONS = [
    PermissionEnum.INTEGRATION_CLIENT_VIEW,
    PermissionEnum.INTEGRATION_CLIENT_MANAGE
] as const;

/** Exact grants paired with structural migration 0267 (SUPER_ADMIN and ADMIN only). */
export const GRANTS: Array<{ role: RoleEnum; permission: PermissionEnum }> = [
    RoleEnum.SUPER_ADMIN,
    RoleEnum.ADMIN
].flatMap((role) => INTEGRATION_CLIENT_PERMISSIONS.map((permission) => ({ role, permission })));

/** Inserts the grants without modifying existing assignments. */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const inserted = await ctx.db
        .insert(rolePermission)
        .values(GRANTS)
        .onConflictDoNothing()
        .returning();
    return {
        summary: `Granted ${inserted.length} of ${GRANTS.length} HOS-2780 integration client role_permission row(s) (rest already present).`,
        counts: { granted: inserted.length, alreadyPresent: GRANTS.length - inserted.length }
    };
}
