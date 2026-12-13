/**
 * Admin ban routes against a real database (HOS-2766 AC-10, AC-18, D-10).
 *
 * Actors are REAL: they sign in on the admin instance and their permissions
 * are resolved from `user_role` + `role_permission` by the actor middleware,
 * never forged with mock headers.
 *
 * AC-18 runs on two database states (`describe.each`):
 * - `baseline`: `role_permission` as the current seed baseline writes it
 *   (CLIENT_MANAGER without `user.block`);
 * - `old baseline + data-migration`: CLIENT_MANAGER still holding
 *   `user.block`, then the real data-migration 0215 run twice, as
 *   `db:seed:migrate` would on staging and prod.
 * Both states also run data-migration 0216, which grants
 * `user.block.privileged` to SUPER_ADMIN (D-10) and proves migration 0290
 * added the enum value.
 *
 * Only the permissions this suite needs are planted; the full baseline lives in
 * `@repo/seed`, which `apps/api` does not depend on.
 *
 * Runs under `vitest.config.integration.ts` (`pnpm test:integration`).
 */
import { and, eq, RRolePermissionModel, rolePermission, users } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as clientManagerNoUserBlock from '../../../../../packages/seed/src/data-migrations/0215-hos-2766-client-manager-no-user-block';
import * as superAdminUserBlockPrivileged from '../../../../../packages/seed/src/data-migrations/0216-hos-2766-super-admin-user-block-privileged';
import type { SeedMigrationCtx } from '../../../../../packages/seed/src/data-migrations/types';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { invalidateRolePermissionsCache } from '../../../src/utils/role-permissions-cache';
import { testDb } from '../../e2e/setup/test-database';
import {
    createDualInstanceHarness,
    type DualInstanceHarness,
    grantRole,
    Jar,
    rebuildAuthInstances,
    sessionRowsOf
} from '../auth/dual-instance.helpers';

let harness: DualInstanceHarness;
const ORIGINAL_DISABLE_AUTH = process.env.HOSPEDA_DISABLE_AUTH;
const MISSING_ID = '00000000-0000-4000-8000-000000000000';

/** The admin-panel grants every staff role of this suite needs. */
const PANEL = [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.ACCESS_API_ADMIN];

/** `role_permission` rows of the current baseline, limited to this suite. */
const BASELINE_ROWS = [
    ...[...PANEL, PermissionEnum.USER_BLOCK, PermissionEnum.USER_READ_ALL].map((permission) => ({
        role: RoleEnum.ADMIN,
        permission
    })),
    { role: RoleEnum.SUPER_ADMIN, permission: PermissionEnum.USER_BLOCK },
    ...[...PANEL, PermissionEnum.USER_READ_ALL, PermissionEnum.USER_UPDATE_ANY].map(
        (permission) => ({ role: RoleEnum.CLIENT_MANAGER, permission })
    )
];

/** The grant the pre-HOS-2766 baseline still had. */
const OLD_CLIENT_MANAGER_BLOCK = {
    role: RoleEnum.CLIENT_MANAGER,
    permission: PermissionEnum.USER_BLOCK
};

const migrationCtx = (): SeedMigrationCtx =>
    ({ db: testDb.getDb(), models: { RRolePermissionModel } }) as unknown as SeedMigrationCtx;

beforeAll(async () => {
    process.env.HOSPEDA_DISABLE_AUTH = 'false';
    validateApiEnv();
    harness = createDualInstanceHarness({ app: initApp() });
    await testDb.setup();
    rebuildAuthInstances({ useSecureCookies: false });
});

afterAll(async () => {
    await testDb.getDb().delete(rolePermission);
    invalidateRolePermissionsCache();
    await testDb.teardown();
    process.env.HOSPEDA_DISABLE_AUTH = ORIGINAL_DISABLE_AUTH;
});

/** Signs a fresh account with `role` in on the admin instance. */
const staff = async ({ role, label }: { readonly role: RoleEnum; readonly label: string }) => {
    const account = await harness.createVerifiedUser({ label });
    await grantRole({ userId: account.userId, role });
    const jar = new Jar();
    expect((await harness.signIn({ jar, surface: 'admin', email: account.email })).status).toBe(
        200
    );
    return { ...account, jar };
};

/** A target holding one web session, optionally wearing `role`. */
const signedInTarget = async ({ role }: { readonly role?: RoleEnum } = {}) => {
    const target = await harness.createVerifiedUser({ label: 'target' });
    if (role) await grantRole({ userId: target.userId, role });
    await harness.signIn({ jar: new Jar(), surface: 'web', email: target.email });
    return target;
};

const isBanned = async ({ userId }: { readonly userId: string }): Promise<boolean> => {
    const rows = await testDb
        .getDb()
        .select({ banned: users.banned })
        .from(users)
        .where(eq(users.id, userId));
    return rows[0]?.banned === true;
};

const ban = ({ jar, userId, body }: { jar: Jar; userId: string; body?: unknown }) =>
    harness.adminApi({
        jar,
        path: `/api/v1/admin/users/${userId}/ban`,
        method: 'POST',
        body: body ?? { reason: 'HOS-2766' }
    });

const unban = ({ jar, userId }: { jar: Jar; userId: string }) =>
    harness.adminApi({ jar, path: `/api/v1/admin/users/${userId}/unban`, method: 'POST' });

const errorOf = async (response: Response) =>
    ((await response.json()) as { error?: { code?: string; reason?: string } }).error;

describe.each([
    { state: 'baseline', oldBaseline: false },
    { state: 'old baseline + data-migration', oldBaseline: true }
])('admin ban routes on a $state database', ({ oldBaseline }) => {
    beforeAll(async () => {
        const db = testDb.getDb();
        await db.delete(rolePermission);
        await db
            .insert(rolePermission)
            .values(oldBaseline ? [...BASELINE_ROWS, OLD_CLIENT_MANAGER_BLOCK] : BASELINE_ROWS);
        if (oldBaseline) {
            // AC-18: the real data-migration, twice (idempotent).
            await clientManagerNoUserBlock.up(migrationCtx());
            const second = await clientManagerNoUserBlock.up(migrationCtx());
            expect(second.counts).toEqual({ removed: 0 });
        }
        await superAdminUserBlockPrivileged.up(migrationCtx());
        invalidateRolePermissionsCache();
    });

    it('AC-18: role_permission has no (CLIENT_MANAGER, user.block); SUPER_ADMIN and ADMIN keep it', async () => {
        // Act
        const holders = await testDb
            .getDb()
            .select({ role: rolePermission.role })
            .from(rolePermission)
            .where(eq(rolePermission.permission, PermissionEnum.USER_BLOCK));
        const privileged = await testDb
            .getDb()
            .select({ role: rolePermission.role })
            .from(rolePermission)
            .where(
                and(
                    eq(rolePermission.permission, PermissionEnum.USER_BLOCK_PRIVILEGED),
                    eq(rolePermission.role, RoleEnum.SUPER_ADMIN)
                )
            );

        // Assert
        expect(holders.map((row: { readonly role: string }) => row.role).sort()).toEqual([
            RoleEnum.ADMIN,
            RoleEnum.SUPER_ADMIN
        ]);
        expect(privileged).toHaveLength(1);
    });

    it('AC-18: a CLIENT_MANAGER gets 403 on ban and unban; nothing changes', async () => {
        // Arrange
        const actor = await staff({ role: RoleEnum.CLIENT_MANAGER, label: 'cm' });
        const target = await signedInTarget();

        // Act
        const banResponse = await ban({ jar: actor.jar, userId: target.userId });
        const unbanResponse = await unban({ jar: actor.jar, userId: target.userId });

        // Assert
        expect(banResponse.status).toBe(403);
        expect((await errorOf(banResponse))?.code).toBe('FORBIDDEN');
        expect(unbanResponse.status).toBe(403);
        expect(await isBanned({ userId: target.userId })).toBe(false);
        expect(await sessionRowsOf({ userId: target.userId })).toHaveLength(1);
    });

    it('AC-10: 401 without a session', async () => {
        // Arrange
        const target = await signedInTarget();

        // Act
        const response = await ban({ jar: new Jar(), userId: target.userId });

        // Assert
        expect(response.status).toBe(401);
    });

    it('AC-10: 400 for a non-UUID id or an empty reason, 404 for a missing user, 422 on self', async () => {
        // Arrange
        const actor = await staff({ role: RoleEnum.ADMIN, label: 'admin-contract' });
        const target = await signedInTarget();

        // Act
        const badId = await ban({ jar: actor.jar, userId: 'not-a-uuid' });
        const emptyReason = await ban({
            jar: actor.jar,
            userId: target.userId,
            body: { reason: '' }
        });
        const missing = await ban({ jar: actor.jar, userId: MISSING_ID });
        const self = await ban({ jar: actor.jar, userId: actor.userId });

        // Assert
        expect(badId.status).toBe(400);
        expect(emptyReason.status).toBe(400);
        expect(missing.status).toBe(404);
        expect(self.status).toBe(422);
        expect((await errorOf(self))?.reason).toBe('CANNOT_BAN_SELF');
        expect(await isBanned({ userId: target.userId })).toBe(false);
    });

    it('AC-10: an ADMIN bans a plain user; unban lets them sign in and creates no session', async () => {
        // Arrange
        const actor = await staff({ role: RoleEnum.ADMIN, label: 'admin-plain' });
        const target = await signedInTarget();

        // Act
        const banned = await ban({ jar: actor.jar, userId: target.userId });
        const unbanned = await unban({ jar: actor.jar, userId: target.userId });

        // Assert
        expect(banned.status).toBe(200);
        expect(unbanned.status).toBe(200);
        expect(await isBanned({ userId: target.userId })).toBe(false);
        expect(await sessionRowsOf({ userId: target.userId })).toHaveLength(0);
        const login = await harness.signIn({ jar: new Jar(), surface: 'web', email: target.email });
        expect(login.status).toBe(200);
    });

    it.each([
        { label: 'a SUPER_ADMIN', role: RoleEnum.SUPER_ADMIN },
        { label: 'an ADMIN', role: RoleEnum.ADMIN }
    ])('D-10: an ADMIN cannot ban or unban $label', async ({ role }) => {
        // Arrange
        const actor = await staff({ role: RoleEnum.ADMIN, label: 'admin-d10' });
        const target = await signedInTarget({ role });

        // Act
        const banResponse = await ban({ jar: actor.jar, userId: target.userId });
        const unbanResponse = await unban({ jar: actor.jar, userId: target.userId });

        // Assert
        expect(banResponse.status).toBe(403);
        expect((await errorOf(banResponse))?.reason).toBe('TARGET_REQUIRES_USER_BLOCK_PRIVILEGED');
        expect(unbanResponse.status).toBe(403);
        expect((await errorOf(unbanResponse))?.reason).toBe(
            'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED'
        );
        expect(await isBanned({ userId: target.userId })).toBe(false);
        expect(await sessionRowsOf({ userId: target.userId })).toHaveLength(1);
    });

    it('D-10: a SUPER_ADMIN bans and unbans an ADMIN', async () => {
        // Arrange
        const actor = await staff({ role: RoleEnum.SUPER_ADMIN, label: 'super-d10' });
        const target = await signedInTarget({ role: RoleEnum.ADMIN });

        // Act
        const banned = await ban({ jar: actor.jar, userId: target.userId });
        const bannedState = await isBanned({ userId: target.userId });
        const unbanned = await unban({ jar: actor.jar, userId: target.userId });

        // Assert
        expect(banned.status).toBe(200);
        expect(bannedState).toBe(true);
        expect(unbanned.status).toBe(200);
        expect(await isBanned({ userId: target.userId })).toBe(false);
    });
});
