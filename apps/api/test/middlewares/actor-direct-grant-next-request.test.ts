/**
 * HOS-3250 AC-5.4 — a direct user grant is seen by the next permission resolution.
 *
 * The overrides cache and `PermissionService` run for real, wired as
 * `src/index.ts` wires them; only the database models are replaced. Without the
 * invalidation, the second resolution would keep serving the warm, grant-less
 * entry for the whole cache lifetime.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { rows } = vi.hoisted(() => ({
    rows: [] as { userId: string; permission: string; effect: string }[]
}));

vi.mock('@repo/db', async () => {
    const { createDbMock } = await import('../helpers/mocks/db-mock');
    return {
        ...createDbMock(),
        // The grant reads the target's hats (`getUserRoles`): it wears none.
        userRole: {},
        getDb: () => ({ select: () => ({ from: () => ({ where: async () => [] }) }) }),
        RUserPermissionModel: class {
            findAll = async () => ({ items: [...rows], total: rows.length });
        }
    };
});
vi.mock('../../src/utils/logger');
vi.mock('../../src/utils/role-permissions-cache', () => ({
    getPermissionsForRoles: vi.fn(async () => []),
    readPermissionsForRolesUncached: vi.fn(async () => [])
}));

import { PermissionService, setUserPermissionsCacheInvalidator } from '@repo/service-core';
import { resolveEffectivePermissions } from '../../src/middlewares/actor';
import {
    destroyUserPermissionsCache,
    invalidateUserPermissionsCache
} from '../../src/utils/user-permissions-cache';

const USER_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const PERMISSION = PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE;

/** What the next request of the user resolves. */
const resolve = () => resolveEffectivePermissions({ userId: USER_ID, roles: [RoleEnum.ADMIN] });

describe('direct user grant and the permission caches (HOS-3250 AC-5.4)', () => {
    afterEach(() => {
        rows.length = 0;
        destroyUserPermissionsCache();
    });

    it('is seen by the resolution right after the grant', async () => {
        setUserPermissionsCacheInvalidator(invalidateUserPermissionsCache);
        const service = new PermissionService(
            {},
            {
                rolePermissionModel: {} as never,
                userPermissionModel: {
                    findOne: async () => undefined,
                    create: async (row: (typeof rows)[number]) => {
                        rows.push(row);
                        return row;
                    }
                } as never,
                userModel: { findById: async () => ({ id: USER_ID }) } as never
            }
        );
        expect((await resolve()).permissions).not.toContain(PERMISSION);

        const result = await service.assignPermissionToUser(
            {
                id: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee',
                roles: [RoleEnum.SUPER_ADMIN],
                permissions: [PermissionEnum.PERMISSION_ASSIGN]
            },
            { userId: USER_ID, permission: PERMISSION }
        );

        expect(result.data).toEqual({ assigned: true });
        expect((await resolve()).permissions).toContain(PERMISSION);
    });
});
