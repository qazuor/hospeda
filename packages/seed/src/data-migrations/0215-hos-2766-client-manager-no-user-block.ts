/**
 * @fileoverview
 * Data migration: 0215-hos-2766-client-manager-no-user-block
 *
 * Companion delta for HOS-2766 D-7: `USER_BLOCK` gates the new admin ban
 * routes (`POST /api/v1/admin/users/{id}/ban` and `/unban`), and the owner
 * decided only SUPER_ADMIN and ADMIN may ban. The seed's `ROLE_PERMISSIONS`
 * (`packages/seed/src/required/rolePermissions.seed.ts`) no longer grants it to
 * `CLIENT_MANAGER`, so a fresh `db:fresh` / `db:fresh-dev` is already right.
 * This migration removes the same grant from environments seeded before the
 * change (staging, prod), per the HOS-25 seed dual-write rule.
 *
 * ## What it touches
 *
 * Exactly one `role_permission` row: `(CLIENT_MANAGER, user.block)`.
 * SUPER_ADMIN and ADMIN keep theirs. `user_permission` (per-user grants) is not
 * touched: an account given `user.block` by hand keeps it, as an explicit
 * decision outside this spec.
 *
 * ## Mechanism
 *
 * `role_permission` has a composite primary key, which `ctx.helpers.safeDelete`
 * does not support. Same approach as `0038-hos-374-cut-editor-panel-access.ts`
 * (which already removed grants from `CLIENT_MANAGER`):
 * `RRolePermissionModel.hardDelete({ role, permission }, ctx.db)`. Deleting a
 * row that does not exist matches zero rows without throwing, so a second run
 * (or a database that never had the row) succeeds with `removed: 0`.
 *
 * ## `destructive` flag
 *
 * `true`, like `0038` and `0010`: it issues a real `DELETE` that narrows
 * access, so the runner's production gate requires the explicit opt-in
 * (`HOSPEDA_ALLOW_DESTRUCTIVE_MIGRATION` / `--allow-destructive`).
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

export const meta = {
    name: '0215-hos-2766-client-manager-no-user-block',
    group: 'required',
    destructive: true
} as const satisfies SeedMigrationModule['meta'];

/**
 * The one grant this migration removes. Exported so the test asserts it
 * against the seed's `ROLE_PERMISSIONS` instead of re-declaring it.
 */
export const GRANT_TO_REMOVE = {
    role: RoleEnum.CLIENT_MANAGER,
    permission: PermissionEnum.USER_BLOCK
} as const;

/**
 * Deletes the `(CLIENT_MANAGER, user.block)` role grant. Idempotent.
 *
 * @param ctx - Seed migration context.
 * @returns A summary and the number of rows removed (0 or 1).
 */
export async function up(ctx: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const rolePermissionModel = new ctx.models.RRolePermissionModel();
    const removed = await rolePermissionModel.hardDelete({ ...GRANT_TO_REMOVE }, ctx.db);

    return {
        summary:
            `HOS-2766 D-7: removed ${removed} (CLIENT_MANAGER, user.block) role_permission row(s); ` +
            'banning stays with SUPER_ADMIN and ADMIN.',
        counts: { removed }
    };
}
