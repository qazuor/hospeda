/**
 * HOS-4498: what a real ADMIN account may and may not do after the permission split.
 *
 * The integration database ships migrations only, so the test writes the baseline
 * ADMIN grants (the same rows the seed and data-migration 0261 write) and resolves
 * the actor from `role_permission` with the resolver the API uses. The refused routes
 * are also called with the one missing permission, so a 403 that came from anything
 * else would fail here.
 */
import { getDb, rolePermission, userRole, users } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import {
    invalidateRolePermissionsCache,
    readPermissionsForRolesUncached
} from '../../../src/utils/role-permissions-cache';
import { testDb } from '../../e2e/setup/test-database';
import { seededPermissionsFor } from '../helpers/seeded-role-permissions';

const ADMIN_ACTOR_ID = crypto.randomUUID();
const TARGET_USER_ID = crypto.randomUUID();

interface RefusedRequest {
    readonly name: string;
    readonly path: string;
    readonly missing: PermissionEnum;
    readonly body?: Record<string, unknown>;
}

const REFUSED: readonly RefusedRequest[] = [
    {
        name: 'subscriptions',
        path: '/api/v1/admin/billing-subscription',
        missing: PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
    },
    {
        name: 'reconciliation marks',
        path: '/api/v1/admin/billing-reconciliation/marks',
        missing: PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
    },
    {
        name: 'billing settings',
        path: '/api/v1/admin/platform-settings/billing.paidSignupsFreeze',
        missing: PermissionEnum.BILLING_SETTINGS_VIEW
    },
    {
        name: 'SEO defaults',
        path: '/api/v1/admin/platform-settings/seo.defaults',
        missing: PermissionEnum.SETTINGS_GENERAL_VIEW
    },
    {
        name: 'the effective set of another vertical',
        path: `/api/v1/admin/users/${TARGET_USER_ID}/effective-set?vertical=venue`,
        missing: PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
    },
    {
        name: 'the free trial summary',
        path: `/api/v1/admin/users/${TARGET_USER_ID}/trial-summary?vertical=accommodation`,
        missing: PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
    },
    {
        name: 'role changes',
        path: `/api/v1/admin/users/${TARGET_USER_ID}/roles`,
        missing: PermissionEnum.USER_UPDATE_ROLES,
        body: { role: RoleEnum.EDITOR }
    }
];

const ALLOWED: ReadonlyArray<{ readonly name: string; readonly path: string }> = [
    { name: 'attractions', path: '/api/v1/admin/attractions' },
    { name: 'owner promotions', path: '/api/v1/admin/owner-promotions' },
    { name: 'the audit log', path: '/api/v1/admin/audit-logs' },
    {
        name: 'what the accommodation form of an owner opens',
        path: `/api/v1/admin/users/${TARGET_USER_ID}/effective-set?vertical=accommodation`
    },
    { name: 'the security log', path: '/api/v1/admin/security-logs' }
];

describe('HOS-4498 ADMIN permission split', () => {
    let app: ReturnType<typeof initApp>;
    let adminPermissions: PermissionEnum[];
    const inserted: { permission: string }[] = [];

    const request = ({
        path,
        body,
        permissions
    }: {
        readonly path: string;
        readonly body?: Record<string, unknown>;
        readonly permissions: readonly PermissionEnum[];
    }) =>
        app.request(path, {
            method: body ? 'POST' : 'GET',
            headers: {
                'content-type': 'application/json',
                'user-agent': 'vitest',
                'x-mock-actor-id': ADMIN_ACTOR_ID,
                'x-mock-actor-role': RoleEnum.ADMIN,
                'x-mock-actor-permissions': JSON.stringify(permissions)
            },
            ...(body && { body: JSON.stringify(body) })
        });

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
        app = initApp();

        await getDb()
            .insert(users)
            .values(
                [ADMIN_ACTOR_ID, TARGET_USER_ID].map((id) => ({
                    id,
                    email: `hos4498-${id}@example.com`,
                    displayName: 'HOS-4498 fixture'
                }))
            );
        const rows = await getDb()
            .insert(rolePermission)
            .values(
                seededPermissionsFor({ role: RoleEnum.ADMIN }).map((permission) => ({
                    role: RoleEnum.ADMIN,
                    permission
                }))
            )
            .onConflictDoNothing()
            .returning({ permission: rolePermission.permission });
        inserted.push(...rows);

        invalidateRolePermissionsCache();
        adminPermissions = await readPermissionsForRolesUncached({ roles: [RoleEnum.ADMIN] });
        invalidateRolePermissionsCache();
    });

    afterAll(async () => {
        await getDb()
            .delete(users)
            .where(inArray(users.id, [ADMIN_ACTOR_ID, TARGET_USER_ID]));
        if (inserted.length > 0) {
            await getDb()
                .delete(rolePermission)
                .where(
                    and(
                        eq(rolePermission.role, RoleEnum.ADMIN),
                        inArray(
                            rolePermission.permission,
                            inserted.map((row) => row.permission)
                        )
                    )
                );
        }
        invalidateRolePermissionsCache();
        await testDb.teardown();
    });

    it.each(REFUSED)('refuses $name with 403', async ({ path, body }) => {
        const res = await request({ path, body, permissions: adminPermissions });

        expect(res.status).toBe(403);
    });

    it('leaves the roles of the target untouched after the refusal', async () => {
        const res = await request({
            path: `/api/v1/admin/users/${TARGET_USER_ID}/roles`,
            body: { role: RoleEnum.EDITOR },
            permissions: adminPermissions
        });

        expect(res.status).toBe(403);
        expect(
            await getDb().select().from(userRole).where(eq(userRole.userId, TARGET_USER_ID))
        ).toEqual([]);
    });

    it.each(REFUSED)('$name answers 2xx with the one permission ADMIN lacks', async ({
        path,
        body,
        missing
    }) => {
        expect(adminPermissions).not.toContain(missing);

        const res = await request({ path, body, permissions: [...adminPermissions, missing] });

        expect(res.ok, `status ${res.status}`).toBe(true);
    });

    it.each(ALLOWED)('reads $name with 200', async ({ path }) => {
        const res = await request({ path, permissions: adminPermissions });

        expect(res.status).toBe(200);
    });
});
