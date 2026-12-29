/**
 * HOS-4495: ADMIN reads the six admin lists it already manages.
 *
 * The grants live in `role_permission` (baseline seed and data-migration 0260
 * both write them). This file does NOT exercise the seed write: the
 * integration database ships migrations only, so the test inserts its own
 * mirror of the grants and then resolves the actor permissions from the test
 * database through the same resolver the API uses — the chain exercised here
 * is granted row → permission resolver → route gate. A baseline seed that
 * drops one of these grants is caught by the @repo/seed tests, not by this
 * file. A plain USER (no ACCESS_PANEL_ADMIN / ACCESS_API_ADMIN) keeps
 * getting 403.
 */
import { getDb, rolePermission } from '@repo/db';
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

const ADMIN_LIST_ROUTES: ReadonlyArray<{ path: string; permission: PermissionEnum }> = [
    { path: '/api/v1/admin/amenities', permission: PermissionEnum.AMENITY_VIEW },
    { path: '/api/v1/admin/features', permission: PermissionEnum.FEATURE_VIEW },
    { path: '/api/v1/admin/attractions', permission: PermissionEnum.ATTRACTION_VIEW },
    {
        path: '/api/v1/admin/points-of-interest',
        permission: PermissionEnum.POINT_OF_INTEREST_VIEW
    },
    { path: '/api/v1/admin/event-locations', permission: PermissionEnum.EVENT_LOCATION_VIEW },
    { path: '/api/v1/admin/post-sponsors', permission: PermissionEnum.POST_SPONSOR_VIEW }
];

const ADMIN_ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const USER_ACTOR_ID = '22222222-2222-4222-8222-222222222222';

/**
 * Grants mirrored from the baseline for the actor resolution: the six view
 * permissions plus the two admin access gates every admin route requires and
 * the POST_SPONSOR_MANAGE gate the post-sponsor service checks for its list.
 * The mirror is deliberately self-contained (not imported from @repo/seed,
 * which this app does not depend on): these rows are what the test inserts
 * and deletes afterwards.
 */
const MIRRORED_ADMIN_GRANTS: ReadonlyArray<PermissionEnum> = [
    ...ADMIN_LIST_ROUTES.map(({ permission }) => permission),
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.ACCESS_API_ADMIN,
    PermissionEnum.POST_SPONSOR_MANAGE
];

function actorHeaders(actor: {
    readonly id: string;
    readonly roles: readonly string[];
    readonly permissions: readonly PermissionEnum[];
}): Record<string, string> {
    return {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        'x-mock-actor-id': actor.id,
        'x-mock-actor-role': actor.roles.join(','),
        'x-mock-actor-permissions': JSON.stringify(actor.permissions)
    };
}

describe('HOS-4495 ADMIN reads the six admin lists', () => {
    let app: ReturnType<typeof initApp>;
    let adminPermissions: PermissionEnum[];
    let userPermissions: PermissionEnum[];
    // The column is text, so the RETURNING rows carry `permission: string`
    // (F1.100 follow-up: this was a tsc error, not a behavior change).
    const inserted: { permission: string }[] = [];

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
        app = initApp();

        // Mirror what the baseline seed / data-migration 0260 write, then read
        // the grants back through the production resolver.
        const rows = await getDb()
            .insert(rolePermission)
            .values(
                MIRRORED_ADMIN_GRANTS.map((permission) => ({
                    role: RoleEnum.ADMIN,
                    permission
                }))
            )
            .onConflictDoNothing()
            .returning({ permission: rolePermission.permission });
        inserted.push(...rows);

        invalidateRolePermissionsCache();
        adminPermissions = await readPermissionsForRolesUncached({ roles: [RoleEnum.ADMIN] });
        userPermissions = await readPermissionsForRolesUncached({ roles: [RoleEnum.USER] });
        invalidateRolePermissionsCache();
    });

    afterAll(async () => {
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

    it('resolves the six view permissions for ADMIN from role_permission', () => {
        for (const { permission } of ADMIN_LIST_ROUTES) {
            expect(adminPermissions).toContain(permission);
        }
    });

    it.each(ADMIN_LIST_ROUTES.map(({ path }) => path))('ADMIN reads %s with 200', async (path) => {
        const res = await app.request(path, {
            headers: actorHeaders({
                id: ADMIN_ACTOR_ID,
                roles: [RoleEnum.ADMIN],
                permissions: adminPermissions
            })
        });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body).toMatchObject({ success: true });
        expect(Array.isArray(body.data.items)).toBe(true);
    });

    it.each(
        ADMIN_LIST_ROUTES.map(({ path }) => path)
    )('a plain USER still gets 403 on %s', async (path) => {
        const res = await app.request(path, {
            headers: actorHeaders({
                id: USER_ACTOR_ID,
                roles: [RoleEnum.USER],
                permissions: userPermissions
            })
        });

        expect(res.status).toBe(403);
    });
});
