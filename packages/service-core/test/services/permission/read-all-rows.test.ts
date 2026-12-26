import type { RRolePermissionModel, RUserPermissionModel } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { PermissionService } from '../../../src/services/permission/permission.service';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';

const role = RoleEnum.ADMIN;
const permission = PermissionEnum.USER_CREATE;
const userId = '11111111-1111-4111-8111-111111111111';
const actor = createActor({ permissions: [PermissionEnum.PERMISSION_VIEW] });
const permissions = Object.values(PermissionEnum)
    .filter((value) => value !== permission)
    .slice(0, 25);

function createReader<T extends Record<string, unknown>>({ rows }: { readonly rows: T[] }) {
    const match = (where: Record<string, unknown>) =>
        rows.filter((row) => Object.entries(where).every(([key, value]) => row[key] === value));
    return {
        findAll: vi.fn(async (where: Record<string, unknown>) => {
            const matches = match(where);
            return { items: matches.slice(0, 20), total: matches.length };
        }),
        findAllRows: vi.fn(async (input: { where: Record<string, unknown>; maxRows: number }) => {
            const matches = match(input.where);
            if (matches.length > input.maxRows) throw new RangeError('Too many rows');
            return matches;
        })
    };
}

describe('complete permission reads', () => {
    // More than twenty distinct roles is impossible in the current schema; repeated
    // fixture roles exercise the service's mapping of every row from its model port.
    const roles = Array.from({ length: 25 }, (_, index) =>
        index % 2 === 0 ? RoleEnum.EDITOR : RoleEnum.HOST
    );
    const userIds = Array.from(
        { length: 25 },
        (_, index) => `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`
    );
    const roleReader = createReader({
        rows: [
            ...permissions.map((value) => ({ role, permission: value })),
            ...roles.map((value) => ({ role: value, permission }))
        ]
    });
    const userReader = createReader({
        rows: [
            ...permissions.map((value) => ({ userId, permission: value })),
            ...userIds.map((value) => ({ userId: value, permission }))
        ]
    });
    const service = new PermissionService(
        { logger: createLoggerMock() },
        {
            rolePermissionModel: roleReader as unknown as RRolePermissionModel,
            userPermissionModel: userReader as unknown as RUserPermissionModel
        }
    );

    it('returns all permissions for a role', async () => {
        const result = await service.getPermissionsForRole(actor, { role });
        expect(result.error).toBeUndefined();
        expect(result.data?.permissions).toEqual(permissions);
    });

    it('returns all permissions for a user', async () => {
        const result = await service.getPermissionsForUser(actor, { userId });
        expect(result.error).toBeUndefined();
        expect(result.data?.permissions).toEqual(permissions);
    });

    it('returns all roles for a permission', async () => {
        const result = await service.getRolesForPermission(actor, { permission });
        expect(result.error).toBeUndefined();
        expect(result.data?.roles).toEqual(roles);
    });

    it('returns all users for a permission with a higher safety bound', async () => {
        const result = await service.getUsersForPermission(actor, { permission });
        expect(result.error).toBeUndefined();
        expect(result.data?.users).toEqual(userIds);
        expect(userReader.findAllRows).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { permission },
                maxRows: 10000
            })
        );
    });
});
