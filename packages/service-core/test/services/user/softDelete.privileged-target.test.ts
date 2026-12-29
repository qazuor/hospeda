/**
 * @file softDelete.privileged-target.test.ts
 *
 * `UserService.softDeleteAccount` (HOS-4437, AC-F5-10.6): deleting an account
 * follows the same rule as banning it, nobody deletes their own account and the
 * last active SUPER_ADMIN stays. The row lock behind the last rule needs a real
 * database: `apps/api/test/integration/user/last-super-admin.test.ts`.
 */

import { UserModel } from '@repo/db';
import {
    PermissionEnum,
    RoleEnum,
    ServiceErrorCode,
    SUPER_ADMIN_ONLY_PERMISSIONS
} from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

const { lockedRows, revokeUserSessionsMock, savepoint, fakeTx } = vi.hoisted(() => {
    const lockedRows = vi.fn();
    const savepoint = { __savepoint: true };
    const fakeTx: Record<string, unknown> = {
        for: lockedRows,
        transaction: (fn: (tx: unknown) => Promise<unknown>) => fn(savepoint)
    };
    for (const step of ['select', 'from', 'innerJoin', 'where', 'orderBy']) {
        fakeTx[step] = () => fakeTx;
    }
    return { lockedRows, savepoint, fakeTx, revokeUserSessionsMock: vi.fn() };
});

vi.mock('../../../src/services/user/user.session-revocation', () => ({
    revokeUserSessions: revokeUserSessionsMock
}));
vi.mock('../../../src/utils/transaction', () => ({
    withServiceTransaction: (fn: (ctx: { tx: unknown; hookState: object }) => Promise<unknown>) =>
        fn({ tx: fakeTx, hookState: {} })
}));

import { UserService } from '../../../src/services/user/user.service';
import { createActor } from '../../factories/actorFactory';
import { createUser } from '../../factories/userFactory';
import { getMockId } from '../../factories/utilsFactory';
import {
    expectForbiddenError,
    expectInternalError,
    expectNotFoundError,
    expectSuccess,
    expectValidationError
} from '../../helpers/assertions';
import { createServiceTestInstance } from '../../helpers/serviceTestFactory';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';

const asMock = <T>(fn: T) => fn as unknown as Mock;

describe('UserService.softDeleteAccount (HOS-4437)', () => {
    const targetId = getMockId('user', 'target') as string;
    const otherSuperAdminId = getMockId('user', 'other-super') as string;
    const admin = createActor({
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.USER_DELETE]
    });
    const superAdmin = createActor({
        roles: [RoleEnum.SUPER_ADMIN],
        permissions: [PermissionEnum.USER_DELETE, ...SUPER_ADMIN_ONLY_PERMISSIONS]
    });
    const readTargetPermissions = vi.fn();
    let service: UserService;
    let model: UserModel;

    beforeEach(() => {
        vi.clearAllMocks();
        readTargetPermissions.mockResolvedValue({
            permissions: new Set([PermissionEnum.USER_UPDATE_PROFILE])
        });
        lockedRows.mockResolvedValue([{ id: otherSuperAdminId }]);
        revokeUserSessionsMock.mockResolvedValue({ revokedCount: 1 });
        model = createTypedModelMock(UserModel, ['findById', 'softDelete']);
        asMock(model.findById).mockResolvedValue(createUser({ id: targetId, deletedAt: null }));
        asMock(model.softDelete).mockResolvedValue(1);
        service = createServiceTestInstance(UserService, model, createLoggerMock());
    });

    const remove = (actor = admin, userId = targetId) =>
        service.softDeleteAccount({ actor, userId, readTargetPermissions });

    it('deletes an ordinary account and closes its sessions', async () => {
        const result = await remove();

        expectSuccess(result);
        expect(result.data).toEqual({ count: 1 });
        expect(readTargetPermissions).toHaveBeenCalledWith(
            expect.objectContaining({ userId: targetId })
        );
        // In a savepoint, so a failed revocation cannot abort the delete.
        expect(revokeUserSessionsMock).toHaveBeenCalledWith({ userId: targetId, tx: savepoint });
    });

    it.each([
        PermissionEnum.USER_BLOCK,
        PermissionEnum.USER_BLOCK_PRIVILEGED
    ])('refuses a target holding %s to an actor without USER_BLOCK_PRIVILEGED', async (permission) => {
        readTargetPermissions.mockResolvedValue({ permissions: new Set([permission]) });

        const result = await remove();

        expectForbiddenError(result);
        expect(result.error?.reason).toBe('TARGET_REQUIRES_USER_BLOCK_PRIVILEGED');
        expect(asMock(model.softDelete)).not.toHaveBeenCalled();
    });

    it('refuses a target granted a reserved permission the actor lacks (HOS-4498)', async () => {
        readTargetPermissions.mockResolvedValue({
            permissions: new Set([PermissionEnum.ACCOUNT_ACT_AS])
        });

        const result = await remove();

        expectForbiddenError(result);
        expect(result.error?.reason).toBe('SUBJECT_OUTRANKS_ACTOR');
        expect(asMock(model.softDelete)).not.toHaveBeenCalled();
    });

    it('lets an actor with every reserved permission delete a privileged target', async () => {
        lockedRows.mockResolvedValue([{ id: otherSuperAdminId }, { id: targetId }]);

        expectSuccess(await remove(superAdmin));
    });

    it('refuses the actor own account, whatever they hold', async () => {
        const result = await remove(superAdmin, superAdmin.id);

        expectValidationError(result);
        expect(result.error?.reason).toBe('CANNOT_DELETE_SELF');
        expect(asMock(model.softDelete)).not.toHaveBeenCalled();
    });

    it('refuses the last active SUPER_ADMIN', async () => {
        lockedRows.mockResolvedValue([{ id: targetId }]);

        const result = await remove(superAdmin);

        expectValidationError(result);
        expect(result.error?.reason).toBe('CANNOT_DELETE_LAST_SUPER_ADMIN');
        expect(asMock(model.softDelete)).not.toHaveBeenCalled();
    });

    it('fails closed when the target permissions cannot be read', async () => {
        readTargetPermissions.mockRejectedValue(new Error('connection reset'));

        expectInternalError(await remove());
        expect(asMock(model.softDelete)).not.toHaveBeenCalled();
    });

    it('answers FORBIDDEN before anything else without USER_DELETE', async () => {
        const result = await remove(createActor({ permissions: [] }), 'not-a-uuid');

        expectForbiddenError(result);
        expect(asMock(model.findById)).not.toHaveBeenCalled();
    });

    it.each([
        ['missing', null],
        ['already deleted', createUser({ id: targetId, deletedAt: new Date() })]
    ])('answers NOT_FOUND for an account %s', async (_label, row) => {
        asMock(model.findById).mockResolvedValue(row);

        const result = await remove();

        expectNotFoundError(result);
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});
