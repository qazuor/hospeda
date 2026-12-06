import type { EntityFavoriteActivityModel, UserBookmarkModel } from '@repo/db';
import { EntityTypeEnum, PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserBookmarkService } from '../../../src/services/userBookmark/userBookmark.service';
import { createActor } from '../../factories/actorFactory';
import { createUserBookmark, createUserBookmarkInput } from '../../factories/userBookmarkFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';

const TX = { __tx: true };

// The real helper opens a database transaction; here it only hands the callback a context.
vi.mock('../../../src/utils/transaction', () => ({
    withServiceTransaction: async (fn: (ctx: unknown) => Promise<unknown>) =>
        fn({ tx: TX, hookState: {} })
}));

describe('UserBookmarkService.createRecordingFavoriteActivity (HOS-2187)', () => {
    const create = vi.fn();
    const insertActivity = vi.fn();
    let service: UserBookmarkService;
    const bookmark = createUserBookmark();
    const actor = createActor({
        id: bookmark.userId,
        permissions: [PermissionEnum.USER_BOOKMARK_CREATE]
    });

    beforeEach(() => {
        vi.clearAllMocks();
        create.mockImplementation(async (data: Record<string, unknown>) => ({
            ...bookmark,
            ...data
        }));
        insertActivity.mockResolvedValue(undefined);
        service = new UserBookmarkService(
            { logger: createLoggerMock() },
            { create } as unknown as UserBookmarkModel,
            { insertActivity } as unknown as EntityFavoriteActivityModel
        );
    });

    it.each([
        EntityTypeEnum.ACCOMMODATION,
        EntityTypeEnum.VENUE,
        EntityTypeEnum.EXPERIENCE
    ])('records the save of a %s inside the same transaction as the bookmark', async (entityType) => {
        const input = createUserBookmarkInput({
            userId: bookmark.userId,
            entityId: bookmark.entityId,
            entityType
        });

        const result = await service.createRecordingFavoriteActivity(actor, input, 'acct-key');

        expect(result.data).toBeDefined();
        expect(create).toHaveBeenCalledWith(expect.anything(), TX);
        expect(insertActivity).toHaveBeenCalledWith(
            { entityType, entityId: bookmark.entityId, accountKey: 'acct-key' },
            TX
        );
    });

    it.each([
        EntityTypeEnum.DESTINATION,
        EntityTypeEnum.EVENT,
        EntityTypeEnum.POST
    ])('writes no activity for a %s bookmark', async (entityType) => {
        const input = createUserBookmarkInput({
            userId: bookmark.userId,
            entityId: bookmark.entityId,
            entityType
        });

        await service.createRecordingFavoriteActivity(actor, input, 'acct-key');

        expect(insertActivity).not.toHaveBeenCalled();
    });

    it('records nothing when the bookmark create fails', async () => {
        create.mockRejectedValue(new Error('insert failed'));
        const input = createUserBookmarkInput({
            userId: bookmark.userId,
            entityId: bookmark.entityId,
            entityType: EntityTypeEnum.ACCOMMODATION
        });

        const result = await service
            .createRecordingFavoriteActivity(actor, input, 'acct-key')
            .catch((error: unknown) => ({ error }));

        expect('error' in result && result.error).toBeTruthy();
        expect(insertActivity).not.toHaveBeenCalled();
    });
});
