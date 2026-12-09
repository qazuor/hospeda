/**
 * @fileoverview HOS-2939 (decision D-4) grants the WhatsApp link review permission
 * (`whatsapp.linkReview.manage`) to SUPER_ADMIN only; ADMIN does not get it yet.
 * Run `db:migrate` (0285) first or the new enum value fails with
 * `invalid input value for enum permission_enum`. The baseline
 * (`rolePermissions.seed.ts`) carries the same grant for fresh DBs.
 */
import { rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Required additive migration metadata. */
export const meta = {
    name: '0211-hos-2939-whatsapp-link-review-permission',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Exact grant paired with structural migration 0285 (SUPER_ADMIN only). */
export const GRANTS: Array<{ role: RoleEnum; permission: PermissionEnum }> = [
    { role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE }
];

/**
 * Inserts the grant without modifying existing assignments.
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
        summary: `Granted ${inserted.length} of ${GRANTS.length} HOS-2939 SUPER_ADMIN-only role_permission row(s) (rest already present).`,
        counts: { granted: inserted.length, alreadyPresent: GRANTS.length - inserted.length }
    };
}
