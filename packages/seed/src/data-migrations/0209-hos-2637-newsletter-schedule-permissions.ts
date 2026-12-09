/**
 * @fileoverview
 * Data migration: 0209-hos-2637-newsletter-schedule-permissions
 *
 * Companion to the role permission baseline. Run after structural migration
 * 0279 commits the corresponding values in permission_enum.
 */
import { rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Additive migration for already-seeded environments. */
export const meta = {
    name: '0209-hos-2637-newsletter-schedule-permissions',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Exact role/permission pairs granted on existing installations. */
export const GRANTS = [RoleEnum.SUPER_ADMIN, RoleEnum.ADMIN].flatMap((role) =>
    [
        PermissionEnum.NEWSLETTER_SCHEDULE_VIEW,
        PermissionEnum.NEWSLETTER_SCHEDULE_WRITE,
        PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE
    ].map((permission) => ({ role, permission }))
);

/** Inserts missing grants without overwriting existing grants. */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const inserted = await db
        .insert(rolePermission)
        .values(GRANTS)
        .onConflictDoNothing()
        .returning();
    return {
        summary: `Granted ${inserted.length} of ${GRANTS.length} newsletter schedule permissions.`,
        counts: { granted: inserted.length, alreadyPresent: GRANTS.length - inserted.length }
    };
}
