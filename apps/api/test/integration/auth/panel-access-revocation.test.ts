import { userPermission, userRole } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createDualInstanceHarness,
    grantRole,
    Jar,
    rebuildAuthInstances
} from './dual-instance.helpers';

let harness: ReturnType<typeof createDualInstanceHarness>;
const originalDisableAuth = process.env.HOSPEDA_DISABLE_AUTH;

beforeAll(async () => {
    process.env.HOSPEDA_DISABLE_AUTH = 'false';
    validateApiEnv();
    harness = createDualInstanceHarness({ app: initApp() });
    await testDb.setup();
    rebuildAuthInstances({ useSecureCookies: false });
});

afterAll(async () => {
    await testDb.teardown();
    if (originalDisableAuth === undefined) delete process.env.HOSPEDA_DISABLE_AUTH;
    else process.env.HOSPEDA_DISABLE_AUTH = originalDisableAuth;
});

it('blocks the same admin session on the next request after losing ADMIN', async () => {
    const { email, userId } = await harness.createVerifiedUser({ label: 'panel-access' });
    await grantRole({ userId, role: RoleEnum.HOST });
    await grantRole({ userId, role: RoleEnum.ADMIN });
    const db = testDb.getDb();
    const permissions = [
        PermissionEnum.ACCESS_API_ADMIN,
        PermissionEnum.ACCESS_PANEL_ADMIN,
        PermissionEnum.USER_READ_ALL
    ];
    await db
        .insert(userPermission)
        .values(permissions.map((permission) => ({ userId, permission })));

    const jar = new Jar();
    expect((await harness.signIn({ jar, surface: 'admin', email })).status).toBe(200);
    const path = '/api/v1/admin/users';
    expect((await harness.adminApi({ jar, path })).status).toBe(200);

    await db
        .delete(userRole)
        .where(and(eq(userRole.userId, userId), eq(userRole.role, RoleEnum.ADMIN)));

    expect((await harness.adminApi({ jar, path })).status).toBe(403);
    expect((await harness.me({ jar, surface: 'admin' })).isAuthenticated).toBe(true);
    expect(
        await db.select().from(userPermission).where(eq(userPermission.userId, userId))
    ).toHaveLength(3);
});
