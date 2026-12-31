/**
 * @fileoverview HOS-4519 grants AI translation of records (`ai.translation.manage`) to
 * SUPER_ADMIN and ADMIN (owner decision). The AI configuration keeps its own permission,
 * `ai.settings.manage`, which stays with SUPER_ADMIN. Run `db:migrate` (0344) first or the
 * new enum value fails with `invalid input value for enum permission_enum`.
 * The baseline (`rolePermissions.seed.ts`) carries the same grants for fresh DBs.
 */
import { rolePermission } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Required additive migration metadata. */
export const meta = {
    name: '0262-hos-4519-ai-translation-permission',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Exact grants paired with structural migration 0344. */
export const GRANTS: Array<{ role: RoleEnum; permission: PermissionEnum }> = [
    { role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.AI_TRANSLATION_MANAGE },
    { role: RoleEnum.ADMIN, permission: PermissionEnum.AI_TRANSLATION_MANAGE }
];

/** Inserts the grants without modifying existing assignments. */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const inserted = await ctx.db
        .insert(rolePermission)
        .values(GRANTS)
        .onConflictDoNothing()
        .returning();
    return {
        summary: `Granted ${inserted.length} of ${GRANTS.length} HOS-4519 role_permission row(s) (rest already present).`,
        counts: { granted: inserted.length, alreadyPresent: GRANTS.length - inserted.length }
    };
}
