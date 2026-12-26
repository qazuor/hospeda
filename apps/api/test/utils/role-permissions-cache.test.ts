/**
 * Unit tests for the role-permissions cache (HOS-296).
 *
 * `getPermissionsForRole(role)` became `getPermissionsForRoles({ roles })`,
 * returning the UNION over every hat the actor wears. Two properties matter and
 * neither is visible from the actor middleware's own tests:
 *
 * 1. **The union is real** — one DB query per distinct role, results merged and
 *    de-duplicated.
 * 2. **The cache key is order-independent** — `[HOST, USER]` and
 *    `[USER, HOST]` are the same set and must resolve to the SAME entry.
 *    An unsorted key would store the identical permission union once per
 *    ordering, which is both a memory leak and a source of confusing
 *    cache-hit-rate behaviour.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { findAllMock } = vi.hoisted(() => ({ findAllMock: vi.fn() }));

vi.mock('@repo/db', () => ({
    RRolePermissionModel: vi.fn(function () {
        return { findAllRows: findAllMock };
    })
}));

vi.mock('../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));

import {
    getPermissionsForRoles,
    invalidateRolePermissionsCache,
    readPermissionsForRolesUncached
} from '../../src/utils/role-permissions-cache';

/** Per-role permission fixtures, deliberately overlapping on `ACCESS_API_PUBLIC`. */
const PERMISSIONS_BY_ROLE: Record<string, PermissionEnum[]> = {
    [RoleEnum.USER]: [PermissionEnum.ACCESS_API_PUBLIC, PermissionEnum.USER_UPDATE_PROFILE],
    [RoleEnum.HOST]: [PermissionEnum.ACCESS_API_PUBLIC, PermissionEnum.ACCOMMODATION_CREATE],
    [RoleEnum.VENUE_OWNER]: [PermissionEnum.VENUE_EDIT_OWN]
};

describe('role-permissions-cache — getPermissionsForRoles (HOS-296)', () => {
    beforeEach(() => {
        invalidateRolePermissionsCache();
        findAllMock.mockReset();
        findAllMock.mockImplementation(async ({ where }: { where: { role: string } }) =>
            (PERMISSIONS_BY_ROLE[where.role] ?? []).map((permission) => ({ permission }))
        );
    });

    it('returns all 308 ADMIN permissions on cold, warm, and uncached reads', async () => {
        const permissions = Object.values(PermissionEnum).slice(0, 308);
        findAllMock.mockResolvedValue(permissions.map((permission) => ({ permission })));
        const input = { roles: [RoleEnum.ADMIN] };

        expect(await getPermissionsForRoles(input)).toEqual(permissions);
        expect(await getPermissionsForRoles(input)).toEqual(permissions);
        expect(findAllMock).toHaveBeenCalledExactlyOnceWith({
            where: { role: RoleEnum.ADMIN },
            maxRows: 2000,
            sortBy: 'permission'
        });
        expect(await readPermissionsForRolesUncached(input)).toEqual(permissions);
        expect(findAllMock).toHaveBeenCalledTimes(2);
    });

    it('returns the union of every held role, de-duplicated', async () => {
        const permissions = await getPermissionsForRoles({
            roles: [RoleEnum.USER, RoleEnum.HOST, RoleEnum.VENUE_OWNER]
        });

        expect([...permissions].sort()).toEqual(
            [
                PermissionEnum.ACCESS_API_PUBLIC,
                PermissionEnum.USER_UPDATE_PROFILE,
                PermissionEnum.ACCOMMODATION_CREATE,
                PermissionEnum.VENUE_EDIT_OWN
            ].sort()
        );
        // ACCESS_API_PUBLIC comes from two roles and must appear exactly once.
        expect(permissions.filter((p) => p === PermissionEnum.ACCESS_API_PUBLIC)).toHaveLength(1);
    });

    it('queries the DB once per DISTINCT role', async () => {
        await getPermissionsForRoles({ roles: [RoleEnum.USER, RoleEnum.HOST, RoleEnum.USER] });

        expect(findAllMock).toHaveBeenCalledTimes(2);
    });

    it('treats [HOST, USER] and [USER, HOST] as the SAME cache entry', async () => {
        const first = await getPermissionsForRoles({ roles: [RoleEnum.HOST, RoleEnum.USER] });
        const callsAfterFirst = findAllMock.mock.calls.length;

        const second = await getPermissionsForRoles({ roles: [RoleEnum.USER, RoleEnum.HOST] });

        // No further DB work: the reversed order hit the same entry.
        expect(findAllMock).toHaveBeenCalledTimes(callsAfterFirst);
        expect([...second].sort()).toEqual([...first].sort());
    });

    it('ignores duplicate roles when building the cache key', async () => {
        const first = await getPermissionsForRoles({ roles: [RoleEnum.HOST, RoleEnum.USER] });
        const callsAfterFirst = findAllMock.mock.calls.length;

        const second = await getPermissionsForRoles({
            roles: [RoleEnum.USER, RoleEnum.HOST, RoleEnum.USER, RoleEnum.HOST]
        });

        expect(findAllMock).toHaveBeenCalledTimes(callsAfterFirst);
        expect([...second].sort()).toEqual([...first].sort());
    });

    it('returns an empty set for an empty role list without touching the DB', async () => {
        const permissions = await getPermissionsForRoles({ roles: [] });

        expect(permissions).toEqual([]);
        expect(findAllMock).not.toHaveBeenCalled();
    });

    it('invalidating one role also drops the cached unions that contained it', async () => {
        await getPermissionsForRoles({ roles: [RoleEnum.HOST, RoleEnum.USER] });
        const callsAfterFirst = findAllMock.mock.calls.length;

        invalidateRolePermissionsCache(RoleEnum.HOST);
        await getPermissionsForRoles({ roles: [RoleEnum.HOST, RoleEnum.USER] });

        // HOST is re-queried; USER is still cached per-role, so exactly one more call.
        expect(findAllMock).toHaveBeenCalledTimes(callsAfterFirst + 1);
    });

    it('falls back to an empty permission list when a role query fails', async () => {
        findAllMock.mockRejectedValueOnce(new Error('db down'));

        const permissions = await getPermissionsForRoles({ roles: [RoleEnum.HOST] });

        expect(permissions).toEqual([]);
    });

    it('propagates a failed uncached read', async () => {
        const error = new Error('db down');
        findAllMock.mockRejectedValueOnce(error);
        await expect(readPermissionsForRolesUncached({ roles: [RoleEnum.ADMIN] })).rejects.toBe(
            error
        );
    });

    it('does NOT cache the degraded union — the next call recovers', async () => {
        // Arrange — first HOST lookup fails, every later one succeeds.
        findAllMock.mockRejectedValueOnce(new Error('db down'));

        // Act
        const degraded = await getPermissionsForRoles({ roles: [RoleEnum.HOST] });
        const recovered = await getPermissionsForRoles({ roles: [RoleEnum.HOST] });

        // Assert — caching the degraded result would keep answering [] for the
        // full 10-minute TTL, i.e. a 403 storm with no error and no log.
        expect(degraded).toEqual([]);
        expect([...recovered].sort()).toEqual(
            [...(PERMISSIONS_BY_ROLE[RoleEnum.HOST] as PermissionEnum[])].sort()
        );
    });

    it('does not cache a union whose OTHER role resolved fine', async () => {
        // Arrange — USER resolves, HOST fails. The partial union must not stick.
        findAllMock.mockResolvedValueOnce(
            (PERMISSIONS_BY_ROLE[RoleEnum.USER] as PermissionEnum[]).map((permission) => ({
                permission
            }))
        );
        findAllMock.mockRejectedValueOnce(new Error('db down'));

        // Act
        const degraded = await getPermissionsForRoles({ roles: [RoleEnum.USER, RoleEnum.HOST] });
        const recovered = await getPermissionsForRoles({ roles: [RoleEnum.USER, RoleEnum.HOST] });

        // Assert
        expect(degraded).not.toContain(PermissionEnum.ACCOMMODATION_CREATE);
        expect([...recovered].sort()).toEqual(
            [
                PermissionEnum.ACCESS_API_PUBLIC,
                PermissionEnum.USER_UPDATE_PROFILE,
                PermissionEnum.ACCOMMODATION_CREATE
            ].sort()
        );
    });
});
