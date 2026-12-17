import { rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Requires structural migration 0313 (adds both values to permission_enum). */
export const meta = {
    name: '0234-hos-3133-listing-review-create-permissions',
    group: 'required',
    destructive: false,
    requiresColumns: [
        { table: 'role_permission', column: 'role' },
        { table: 'role_permission', column: 'permission' }
    ]
} as const satisfies SeedMigrationModule['meta'];

/** Snapshot of accommodation review-create roles at the HOS-3133 decision. */
export const GRANTS = [
    RoleEnum.SUPER_ADMIN,
    RoleEnum.ADMIN,
    RoleEnum.EDITOR,
    RoleEnum.HOST,
    RoleEnum.USER
].flatMap((role) =>
    [PermissionEnum.VENUE_REVIEW_CREATE, PermissionEnum.EXPERIENCE_REVIEW_CREATE].map(
        (permission) => ({ role, permission })
    )
);

/** Adds the baseline grants without changing existing permissions; safe to replay. */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const inserted = await ctx.db
        .insert(rolePermission)
        .values(GRANTS)
        .onConflictDoNothing()
        .returning();
    return {
        summary: `Granted ${inserted.length} of ${GRANTS.length} listing review-create permissions.`,
        counts: { granted: inserted.length, alreadyPresent: GRANTS.length - inserted.length }
    };
}
