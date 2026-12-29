/**
 * @file update.privileged-target.test.ts
 *
 * Editing somebody else's account follows the same rule as banning, deleting and
 * restoring it (HOS-4498, rule of HOS-2766 D-10), for `update` and
 * `updateVisibility`, whoever calls them.
 */

import { UserModel } from '@repo/db';
import {
    PermissionEnum,
    RoleEnum,
    ServiceErrorCode,
    SUPER_ADMIN_ONLY_PERMISSIONS,
    VisibilityEnum
} from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import {
    SUBJECT_OUTRANKS_ACTOR,
    TARGET_REQUIRES_USER_BLOCK_PRIVILEGED
} from '../../../src/services/user/user.privileged-target';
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
import { createLoggerMock, createTypedModelMock } from '../../utils/modelMockFactory';

const asMock = <T>(fn: T) => fn as unknown as Mock;

describe('editing a privileged account (HOS-4498)', () => {
    const target = createUser({ id: getMockId('user', 'target') as string });
    const admin = createActor({
        id: getMockId('user', 'admin') as string,
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.USER_UPDATE_ANY]
    });
    const superAdmin = createActor({
        id: getMockId('user', 'super') as string,
        roles: [RoleEnum.SUPER_ADMIN],
        permissions: [PermissionEnum.USER_UPDATE_ANY, ...SUPER_ADMIN_ONLY_PERMISSIONS]
    });
    const readTargetPermissions = vi.fn();
    let model: UserModel;
    let service: UserService;

    beforeEach(() => {
        vi.clearAllMocks();
        readTargetPermissions.mockResolvedValue({
            permissions: new Set([PermissionEnum.USER_BLOCK])
        });
        model = createTypedModelMock(UserModel, ['findById', 'update']);
        asMock(model.findById).mockResolvedValue(target);
        asMock(model.update).mockResolvedValue(target);
        service = new UserService({ logger: createLoggerMock(), readTargetPermissions }, model);
    });

    const operations = [
        {
            name: 'update',
            run: (actor: typeof admin, on = service) =>
                on.update(actor, target.id, { displayName: 'Changed' })
        },
        {
            name: 'updateVisibility',
            run: (actor: typeof admin, on = service) =>
                on.updateVisibility(actor, target.id, VisibilityEnum.PRIVATE)
        }
    ];

    describe.each(operations)('$name', ({ run }) => {
        it.each([
            PermissionEnum.USER_BLOCK,
            PermissionEnum.USER_BLOCK_PRIVILEGED
        ])('refuses a target holding %s, with the reason of the ban', async (permission) => {
            readTargetPermissions.mockResolvedValue({ permissions: new Set([permission]) });

            const result = await run(admin);

            expectForbiddenError(result);
            expect(result.error?.reason).toBe(TARGET_REQUIRES_USER_BLOCK_PRIVILEGED);
            expect(readTargetPermissions).toHaveBeenCalledWith({ userId: target.id });
            expect(model.update).not.toHaveBeenCalled();
        });

        it.each(
            SUPER_ADMIN_ONLY_PERMISSIONS.filter(
                (permission) => permission !== PermissionEnum.USER_BLOCK_PRIVILEGED
            )
        )('refuses a target granted the reserved %s, which the actor lacks', async (permission) => {
            readTargetPermissions.mockResolvedValue({ permissions: new Set([permission]) });

            const result = await run(admin);

            expectForbiddenError(result);
            expect(result.error?.reason).toBe(SUBJECT_OUTRANKS_ACTOR);
            expect(model.update).not.toHaveBeenCalled();
        });

        it('edits a target whose reserved permission the actor holds too', async () => {
            readTargetPermissions.mockResolvedValue({
                permissions: new Set([PermissionEnum.ACCOUNT_ACT_AS])
            });
            const peer = createActor({
                id: admin.id,
                roles: [RoleEnum.ADMIN],
                permissions: [PermissionEnum.USER_UPDATE_ANY, PermissionEnum.ACCOUNT_ACT_AS]
            });

            expectSuccess(await run(peer));
        });

        it('still compares the rest for an actor holding USER_BLOCK_PRIVILEGED alone', async () => {
            readTargetPermissions.mockResolvedValue({
                permissions: new Set([PermissionEnum.USER_BLOCK, PermissionEnum.BILLING_REFUND])
            });
            const partial = createActor({
                id: admin.id,
                roles: [RoleEnum.ADMIN],
                permissions: [PermissionEnum.USER_UPDATE_ANY, PermissionEnum.USER_BLOCK_PRIVILEGED]
            });

            const result = await run(partial);

            expect(result.error?.reason).toBe(SUBJECT_OUTRANKS_ACTOR);
        });

        it('edits a target that cannot block users', async () => {
            readTargetPermissions.mockResolvedValue({
                permissions: new Set([
                    PermissionEnum.USER_UPDATE_PROFILE,
                    // Ordinary, and the actor lacks it: it does not protect the account.
                    PermissionEnum.ACCOMMODATION_UPDATE_OWN
                ])
            });

            expectSuccess(await run(admin));
            expect(model.update).toHaveBeenCalledOnce();
        });

        it('edits a privileged target for an actor holding every reserved permission', async () => {
            expectSuccess(await run(superAdmin));
            expect(readTargetPermissions).not.toHaveBeenCalled();
        });

        it('writes nothing when the target permissions cannot be read', async () => {
            readTargetPermissions.mockRejectedValue(new Error('database down'));

            expectInternalError(await run(admin));
            expect(model.update).not.toHaveBeenCalled();
        });

        it('fails closed on a service built without the permission reader', async () => {
            const result = await run(admin, new UserService({ logger: createLoggerMock() }, model));

            expectInternalError(result);
            expect(model.update).not.toHaveBeenCalled();
        });

        it('answers NOT_FOUND before reading the permissions of a missing target', async () => {
            asMock(model.findById).mockResolvedValue(null);

            expectNotFoundError(await run(admin));
            expect(readTargetPermissions).not.toHaveBeenCalled();
        });
    });

    it('lets a privileged account edit itself', async () => {
        const self = createActor({
            id: target.id,
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.USER_BLOCK]
        });

        expectSuccess(await service.update(self, target.id, { displayName: 'Mine' }));
        expect(readTargetPermissions).not.toHaveBeenCalled();
    });

    it('refuses an actor without USER_UPDATE_ANY before looking at the target', async () => {
        const reader = createActor({
            id: getMockId('user', 'reader') as string,
            roles: [RoleEnum.CLIENT_MANAGER],
            permissions: [PermissionEnum.USER_READ_ALL]
        });

        const result = await service.update(reader, target.id, { displayName: 'Changed' });

        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(result.error?.reason).toBeUndefined();
        expect(readTargetPermissions).not.toHaveBeenCalled();
    });
});
