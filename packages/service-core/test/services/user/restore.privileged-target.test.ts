/**
 * @file restore.privileged-target.test.ts
 *
 * `UserService.restoreAccount` (HOS-4437): a deleted account keeps its roles, so
 * restoring it follows the same privileged-target rule as banning and deleting it.
 */

import { accountClosureModel, UserModel } from '@repo/db';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { UserService } from '../../../src/services/user/user.service';
import { createActor } from '../../factories/actorFactory';
import { createUser } from '../../factories/userFactory';
import { getMockId } from '../../factories/utilsFactory';
import {
    expectForbiddenError,
    expectInternalError,
    expectNotFoundError,
    expectSuccess
} from '../../helpers/assertions';
import { createServiceTestInstance } from '../../helpers/serviceTestFactory';
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';

const asMock = <T>(fn: T) => fn as unknown as Mock;

describe('UserService.restoreAccount (HOS-4437)', () => {
    const targetId = getMockId('user', 'target') as string;
    const admin = createActor({ permissions: [PermissionEnum.USER_RESTORE] });
    const readTargetPermissions = vi.fn();
    let service: UserService;
    let model: UserModel;

    const restore = (actor = admin, userId = targetId) =>
        service.restoreAccount({ actor, userId, readTargetPermissions });

    beforeEach(() => {
        vi.clearAllMocks();
        readTargetPermissions.mockResolvedValue({
            permissions: new Set([PermissionEnum.USER_UPDATE_PROFILE])
        });
        vi.spyOn(accountClosureModel, 'isClosed').mockResolvedValue(false);
        model = createTypedModelMock(UserModel, ['findById', 'restore']);
        asMock(model.findById).mockResolvedValue(
            createUser({ id: targetId, deletedAt: new Date() })
        );
        asMock(model.restore).mockResolvedValue(1);
        service = createServiceTestInstance(UserService, model, createLoggerMock());
    });

    it('restores an ordinary account', async () => {
        const result = await restore();

        expectSuccess(result);
        expect(result.data).toEqual({ count: 1 });
        expect(asMock(model.restore)).toHaveBeenCalledOnce();
    });

    it.each([
        PermissionEnum.USER_BLOCK,
        PermissionEnum.USER_BLOCK_PRIVILEGED
    ])('refuses a target holding %s to an actor without USER_BLOCK_PRIVILEGED', async (permission) => {
        readTargetPermissions.mockResolvedValue({ permissions: new Set([permission]) });

        const result = await restore();

        expectForbiddenError(result);
        expect(result.error?.reason).toBe('TARGET_REQUIRES_USER_BLOCK_PRIVILEGED');
        expect(asMock(model.restore)).not.toHaveBeenCalled();

        expectSuccess(
            await restore(
                createActor({
                    permissions: [PermissionEnum.USER_RESTORE, PermissionEnum.USER_BLOCK_PRIVILEGED]
                })
            )
        );
    });

    it('refuses a target granted a reserved permission the actor lacks (HOS-4498)', async () => {
        readTargetPermissions.mockResolvedValue({
            permissions: new Set([PermissionEnum.ACCOUNT_ACT_AS])
        });

        const result = await restore();

        expectForbiddenError(result);
        expect(result.error?.reason).toBe('SUBJECT_OUTRANKS_ACTOR');
        expect(asMock(model.restore)).not.toHaveBeenCalled();
    });

    it('refuses a closed account, through any caller of `restore` (HOS-4501)', async () => {
        vi.spyOn(accountClosureModel, 'isClosed').mockResolvedValue(true);

        for (const result of [await restore(), await service.restore(admin, targetId)]) {
            expect(result.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
            expect(result.error?.reason).toBe('ACCOUNT_CLOSED');
        }
        expect(asMock(model.restore)).not.toHaveBeenCalled();
    });

    it('fails closed when the target permissions cannot be read', async () => {
        readTargetPermissions.mockRejectedValue(new Error('connection reset'));

        expectInternalError(await restore());
        expect(asMock(model.restore)).not.toHaveBeenCalled();
    });

    it('answers FORBIDDEN before anything else without USER_RESTORE', async () => {
        const result = await restore(createActor({ permissions: [] }), 'not-a-uuid');

        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(asMock(model.findById)).not.toHaveBeenCalled();
    });

    it('answers NOT_FOUND for an account that never existed', async () => {
        asMock(model.findById).mockResolvedValue(null);

        expectNotFoundError(await restore());
        expect(readTargetPermissions).not.toHaveBeenCalled();
    });
});
