import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    clearFeatureFlagCache,
    FeatureFlagService
} from '../../../src/services/feature-flags/feature-flags.service';
import type { Actor } from '../../../src/types';
import type { StandardModelMock } from '../../utils/modelMockFactory';
import { createModelMock } from '../../utils/modelMockFactory';

/** The transaction every write must go through. */
const transaction = vi.hoisted(() => ({ tx: { name: 'tx' } }));

vi.mock('../../../src/utils/transaction', () => ({
    withServiceTransaction: (fn: (ctx: { tx: unknown; hookState: object }) => Promise<unknown>) =>
        fn({ tx: transaction.tx, hookState: {} })
}));

type FeatureFlagModelMock = StandardModelMock & {
    findAllForEvaluation: ReturnType<typeof vi.fn>;
    findByKey: ReturnType<typeof vi.fn>;
    createAuditLog: ReturnType<typeof vi.fn>;
    findAuditLogByFlagId: ReturnType<typeof vi.fn>;
    toggleActive: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
};

describe('FeatureFlagService', () => {
    let service: FeatureFlagService;
    let mockModel: FeatureFlagModelMock;

    const mockFlag = {
        id: '00000000-0000-4000-8000-000000000001',
        key: 'new-checkout',
        description: 'Enable new checkout flow',
        enabled: true,
        isActive: true,
        forceOnUserIds: [],
        forceOffUserIds: [],
        enabledForRoles: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        createdById: null,
        updatedById: null
    };

    const mockAuditLogEntry = {
        id: '00000000-0000-4000-8000-000000000010',
        flagId: '00000000-0000-4000-8000-000000000001',
        action: 'created',
        previousValue: null,
        newValue: { key: 'new-checkout', enabled: false, isActive: true },
        reason: null,
        performedById: '00000000-0000-4000-8000-000000000100',
        createdAt: new Date()
    };

    const actor: Actor = {
        id: '00000000-0000-4000-8000-000000000100',
        roles: [RoleEnum.SUPER_ADMIN],
        permissions: [PermissionEnum.FEATURE_FLAG_MANAGE]
    };

    const actorNoPerms: Actor = {
        id: '00000000-0000-4000-8000-000000000200',
        roles: [RoleEnum.HOST],
        permissions: []
    };

    beforeEach(() => {
        mockModel = createModelMock([
            'findAllForEvaluation',
            'findByKey',
            'findAll',
            'create',
            'update',
            'delete',
            'toggleActive',
            'createAuditLog',
            'findAuditLogByFlagId'
        ]) as FeatureFlagModelMock;
        service = new FeatureFlagService(mockModel as never);
        clearFeatureFlagCache();
    });

    describe('adminList()', () => {
        it('returns paginated flags for authorized actor', async () => {
            const paginatedResult = {
                items: [mockFlag],
                pagination: {
                    page: 1,
                    pageSize: 10,
                    total: 1,
                    totalPages: 1,
                    hasNextPage: false,
                    hasPreviousPage: false
                }
            };
            mockModel.findAll.mockResolvedValue(paginatedResult);

            const result = await service.adminList(actor, {
                page: 1,
                pageSize: 10,
                sort: 'createdAt:desc',
                status: 'all',
                includeDeleted: false
            });

            expect(result).toEqual(paginatedResult);
            expect(mockModel.findAll).toHaveBeenCalledWith({
                search: undefined,
                isActive: undefined,
                enabled: undefined,
                page: 1,
                pageSize: 10
            });
        });

        it('throws FORBIDDEN for unauthorized actor', async () => {
            await expect(
                service.adminList(actorNoPerms, {
                    page: 1,
                    pageSize: 10,
                    sort: 'createdAt:desc',
                    status: 'all',
                    includeDeleted: false
                })
            ).rejects.toThrow(/FEATURE_FLAG_MANAGE/);
        });
    });

    describe('getById()', () => {
        it('returns flag for authorized actor', async () => {
            mockModel.findById.mockResolvedValue(mockFlag);

            const result = await service.getById(actor, mockFlag.id);

            expect(result).toEqual(mockFlag);
        });

        it('throws NOT_FOUND when flag does not exist', async () => {
            mockModel.findById.mockResolvedValue(null);

            await expect(service.getById(actor, 'nonexistent-id')).rejects.toThrow(/not found/i);
        });

        it('throws FORBIDDEN for unauthorized actor', async () => {
            await expect(service.getById(actorNoPerms, mockFlag.id)).rejects.toThrow(
                /FEATURE_FLAG_MANAGE/
            );
        });
    });

    describe('createFlag()', () => {
        const createInput = {
            key: 'new-flag',
            description: 'A new feature flag',
            enabled: true,
            isActive: true,
            forceOnUserIds: [],
            forceOffUserIds: [],
            enabledForRoles: []
        };

        it('creates a flag and writes audit log', async () => {
            mockModel.findByKey.mockResolvedValue(null);
            mockModel.create.mockResolvedValue(mockFlag);
            mockModel.createAuditLog.mockResolvedValue(mockAuditLogEntry);

            const result = await service.createFlag(actor, createInput);

            expect(result).toEqual(mockFlag);
            expect(mockModel.create).toHaveBeenCalledWith(
                { ...createInput, createdById: actor.id },
                transaction.tx
            );
            expect(mockModel.createAuditLog).toHaveBeenCalledWith(
                {
                    flagId: mockFlag.id,
                    action: 'created',
                    changedFields: Object.keys(createInput),
                    performedById: actor.id
                },
                transaction.tx
            );
        });

        it('throws ALREADY_EXISTS when key already exists', async () => {
            mockModel.findByKey.mockResolvedValue(mockFlag);

            await expect(service.createFlag(actor, createInput)).rejects.toMatchObject({
                code: 'ALREADY_EXISTS'
            });
            expect(mockModel.create).not.toHaveBeenCalled();
        });

        it('throws ALREADY_EXISTS when a concurrent create took the key first', async () => {
            mockModel.findByKey.mockResolvedValue(null);
            // Drizzle wraps the driver error: the SQLSTATE is on its cause.
            mockModel.create.mockRejectedValue(
                new Error('Failed query', {
                    cause: Object.assign(new Error('duplicate key'), { code: '23505' })
                })
            );

            await expect(service.createFlag(actor, createInput)).rejects.toMatchObject({
                code: 'ALREADY_EXISTS'
            });
            expect(mockModel.createAuditLog).not.toHaveBeenCalled();
        });

        it('lets any other database error through', async () => {
            mockModel.findByKey.mockResolvedValue(null);
            mockModel.create.mockRejectedValue(new Error('connection lost'));

            await expect(service.createFlag(actor, createInput)).rejects.toThrow('connection lost');
        });

        it('throws FORBIDDEN for unauthorized actor', async () => {
            await expect(service.createFlag(actorNoPerms, createInput)).rejects.toThrow(
                /FEATURE_FLAG_MANAGE/
            );
        });
    });

    describe('updateFlag()', () => {
        const updateInput = { description: 'Updated description' };

        it('updates flag and writes audit log', async () => {
            const updatedFlag = { ...mockFlag, description: 'Updated description' };
            mockModel.findById.mockResolvedValue(mockFlag);
            mockModel.update.mockResolvedValue(updatedFlag);
            mockModel.createAuditLog.mockResolvedValue(mockAuditLogEntry);

            // `enabled` travels with the value it already had: it did not change.
            const result = await service.updateFlag(actor, mockFlag.id, {
                ...updateInput,
                enabled: mockFlag.enabled,
                reason: 'Clearer text'
            });

            expect(result).toEqual(updatedFlag);
            expect(mockModel.update).toHaveBeenCalledWith(
                mockFlag.id,
                { ...updateInput, enabled: mockFlag.enabled, updatedById: actor.id },
                transaction.tx
            );
            expect(mockModel.createAuditLog).toHaveBeenCalledWith(
                {
                    flagId: mockFlag.id,
                    action: 'updated',
                    changedFields: ['description'],
                    reason: 'Clearer text',
                    performedById: actor.id
                },
                transaction.tx
            );
        });

        it('names the segmentation fields without the users or the roles in them', async () => {
            const targeted = '00000000-0000-4000-8000-000000000777';
            const change = { forceOnUserIds: [targeted], enabledForRoles: [RoleEnum.EDITOR] };
            mockModel.findById.mockResolvedValue(mockFlag);
            mockModel.update.mockResolvedValue({ ...mockFlag, ...change });

            await service.updateFlag(actor, mockFlag.id, change);

            const entry = mockModel.createAuditLog.mock.calls[0]?.[0];
            expect(new Set(entry.changedFields)).toEqual(
                new Set(['forceOnUserIds', 'enabledForRoles'])
            );
            expect(JSON.stringify(entry)).not.toContain(targeted);
            expect(JSON.stringify(entry)).not.toContain(RoleEnum.EDITOR);
        });

        it('refuses a key change and writes nothing', async () => {
            mockModel.findById.mockResolvedValue(mockFlag);

            await expect(
                service.updateFlag(actor, mockFlag.id, { key: 'renamed' } as never)
            ).rejects.toThrow();
            expect(mockModel.update).not.toHaveBeenCalled();
        });

        it('throws NOT_FOUND when flag does not exist', async () => {
            mockModel.findById.mockResolvedValue(null);

            await expect(service.updateFlag(actor, 'nonexistent-id', updateInput)).rejects.toThrow(
                /not found/i
            );
        });

        it('throws FORBIDDEN for unauthorized actor', async () => {
            await expect(
                service.updateFlag(actorNoPerms, mockFlag.id, updateInput)
            ).rejects.toThrow(/FEATURE_FLAG_MANAGE/);
        });
    });

    describe('toggleFlag()', () => {
        it('activates flag and writes audit log', async () => {
            const toggledFlag = { ...mockFlag, isActive: true };
            mockModel.findById.mockResolvedValue({ ...mockFlag, isActive: false });
            mockModel.toggleActive.mockResolvedValue(toggledFlag);
            mockModel.createAuditLog.mockResolvedValue(mockAuditLogEntry);

            const result = await service.toggleFlag(actor, mockFlag.id, true);

            expect(result).toEqual(toggledFlag);
            expect(mockModel.toggleActive).toHaveBeenCalledWith(
                mockFlag.id,
                { isActive: true, reason: undefined, performedById: actor.id },
                transaction.tx
            );
            expect(mockModel.createAuditLog).toHaveBeenCalledWith(
                {
                    flagId: mockFlag.id,
                    action: 'activated',
                    changedFields: ['isActive'],
                    reason: undefined,
                    performedById: actor.id
                },
                transaction.tx
            );
        });

        it('deactivates flag with reason and writes audit log', async () => {
            const toggledFlag = { ...mockFlag, isActive: false };
            mockModel.findById.mockResolvedValue(mockFlag);
            mockModel.toggleActive.mockResolvedValue(toggledFlag);
            mockModel.createAuditLog.mockResolvedValue(mockAuditLogEntry);

            const result = await service.toggleFlag(
                actor,
                mockFlag.id,
                false,
                'Kill switch: bug in production'
            );

            expect(result).toEqual(toggledFlag);
            expect(mockModel.toggleActive).toHaveBeenCalledWith(
                mockFlag.id,
                {
                    isActive: false,
                    reason: 'Kill switch: bug in production',
                    performedById: actor.id
                },
                transaction.tx
            );
            expect(mockModel.createAuditLog).toHaveBeenCalledWith(
                {
                    flagId: mockFlag.id,
                    action: 'deactivated',
                    changedFields: ['isActive'],
                    reason: 'Kill switch: bug in production',
                    performedById: actor.id
                },
                transaction.tx
            );
        });

        it('throws NOT_FOUND when flag does not exist', async () => {
            mockModel.findById.mockResolvedValue(null);

            await expect(service.toggleFlag(actor, 'nonexistent-id', true)).rejects.toThrow(
                /not found/i
            );
        });

        it('throws FORBIDDEN for unauthorized actor', async () => {
            await expect(service.toggleFlag(actorNoPerms, mockFlag.id, true)).rejects.toThrow(
                /FEATURE_FLAG_MANAGE/
            );
        });
    });

    describe('deleteFlag()', () => {
        it('invalidates a live flag evaluated during deletion', async () => {
            const flag = { ...mockFlag, key: 'delete-during-read' };
            mockModel.findById.mockResolvedValue(flag);
            mockModel.findAllForEvaluation.mockResolvedValue([flag]);
            mockModel.softDelete.mockImplementation(async () => {
                expect(await service.evaluateFlag(flag.key)).toBe(true);
                mockModel.findAllForEvaluation.mockResolvedValue([]);
            });

            await service.deleteFlag(actor, flag.id);

            expect(await service.evaluateFlag(flag.key)).toBe(false);
        });

        it('forgets the cached flag when the delete was saved but its reply was lost', async () => {
            const flag = { ...mockFlag, key: 'delete-reply-lost' };
            mockModel.findById.mockResolvedValue(flag);
            mockModel.findAllForEvaluation.mockResolvedValue([flag]);
            expect(await service.evaluateFlag(flag.key)).toBe(true);
            mockModel.softDelete.mockImplementationOnce(async () => {
                mockModel.findAllForEvaluation.mockResolvedValue([]);
                throw new Error('connection lost');
            });

            await expect(service.deleteFlag(actor, flag.id)).rejects.toThrow('connection lost');

            expect(await service.evaluateFlag(flag.key)).toBe(false);
        });

        it('does not cache a pre-delete read that resolves after deletion', async () => {
            const flag = { ...mockFlag, key: 'delete-before-read-resolves' };
            let resolveRead: (value: (typeof flag)[]) => void = () => {};
            const promise = new Promise<(typeof flag)[]>((resolve) => {
                resolveRead = resolve;
            });
            mockModel.findById.mockResolvedValue(flag);
            mockModel.findAllForEvaluation.mockReturnValueOnce(promise).mockResolvedValue([]);

            const inFlight = service.evaluateFlag(flag.key);
            await service.deleteFlag(actor, flag.id);
            resolveRead([flag]);
            await inFlight;

            expect(await service.evaluateFlag(flag.key)).toBe(false);
        });

        it('deletes the flag and writes audit log', async () => {
            mockModel.findById.mockResolvedValue(mockFlag);
            mockModel.softDelete.mockResolvedValue(undefined);

            await service.deleteFlag(actor, mockFlag.id, 'Retired');

            expect(mockModel.softDelete).toHaveBeenCalledWith(mockFlag.id, transaction.tx);
            expect(mockModel.createAuditLog).toHaveBeenCalledWith(
                {
                    flagId: mockFlag.id,
                    action: 'deleted',
                    changedFields: [],
                    reason: 'Retired',
                    performedById: actor.id
                },
                transaction.tx
            );
        });

        it('throws NOT_FOUND when flag does not exist', async () => {
            mockModel.findById.mockResolvedValue(null);

            await expect(service.deleteFlag(actor, 'nonexistent-id')).rejects.toThrow(/not found/i);
        });

        it('throws FORBIDDEN for unauthorized actor', async () => {
            await expect(service.deleteFlag(actorNoPerms, mockFlag.id)).rejects.toThrow(
                /FEATURE_FLAG_MANAGE/
            );
        });
    });

    describe('getAuditLog()', () => {
        it('returns the names of the changed fields', async () => {
            mockModel.findAuditLogByFlagId.mockResolvedValue([
                { ...mockAuditLogEntry, newValue: { changedFields: ['description'] } }
            ]);

            const [entry] = await service.getAuditLog(actor, mockFlag.id);

            expect(entry?.changedFields).toEqual(['description']);
        });

        it('returns the entries without the values they stored', async () => {
            mockModel.findAuditLogByFlagId.mockResolvedValue([mockAuditLogEntry]);

            const result = await service.getAuditLog(actor, mockFlag.id);

            // Exact: a stored value must not travel under any name.
            expect(result).toStrictEqual([
                {
                    id: mockAuditLogEntry.id,
                    action: 'created',
                    changedFields: [],
                    reason: null,
                    performedById: mockAuditLogEntry.performedById,
                    createdAt: mockAuditLogEntry.createdAt
                }
            ]);
            expect(mockModel.findAuditLogByFlagId).toHaveBeenCalledWith(mockFlag.id);
        });

        it('returns empty array when no audit entries exist', async () => {
            mockModel.findAuditLogByFlagId.mockResolvedValue([]);

            const result = await service.getAuditLog(actor, mockFlag.id);

            expect(result).toEqual([]);
        });

        it('throws FORBIDDEN for unauthorized actor', async () => {
            await expect(service.getAuditLog(actorNoPerms, mockFlag.id)).rejects.toThrow(
                /FEATURE_FLAG_MANAGE/
            );
        });
    });
});
