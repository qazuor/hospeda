import type { EntityFavoriteActivityModel, UserBookmarkModel } from '@repo/db';
import {
    EntityTypeEnum,
    PermissionEnum,
    PublicationStatusEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    type ListingModels,
    UserBookmarkService
} from '../../../src/services/userBookmark/userBookmark.service';
import { createActor } from '../../factories/actorFactory';
import { createUserBookmark, createUserBookmarkInput } from '../../factories/userBookmarkFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';

const { executeLock, shareListing, committed } = vi.hoisted(() => ({
    executeLock: vi.fn(),
    /** Whether the listing is still there once its row is shared. */
    shareListing: vi.fn(),
    /** Rows that survived a transaction: what a COMMIT would have persisted. */
    committed: [] as unknown[]
}));
const TX = { __tx: true, execute: executeLock };

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    shareListingForCalendarWrite: shareListing
}));

// The real helper opens a database transaction. This stand-in hands the callback a context
// and models atomicity: rows created inside it persist only if the callback resolves.
vi.mock('../../../src/utils/transaction', () => ({
    withServiceTransaction: async (fn: (ctx: unknown) => Promise<unknown>) => {
        const snapshot = [...committed];
        try {
            return await fn({ tx: TX, hookState: {} });
        } catch (error) {
            committed.length = 0;
            committed.push(...snapshot);
            throw error;
        }
    }
}));

describe('UserBookmarkService.createRecordingFavoriteActivity (HOS-2187)', () => {
    const create = vi.fn();
    const findOne = vi.fn();
    const insertActivity = vi.fn();
    const listingFindOne = vi.fn();
    let service: UserBookmarkService;
    const bookmark = createUserBookmark();
    const actor = createActor({
        id: bookmark.userId,
        permissions: [PermissionEnum.USER_BOOKMARK_CREATE]
    });

    beforeEach(() => {
        vi.clearAllMocks();
        committed.length = 0;
        findOne.mockResolvedValue(null);
        shareListing.mockResolvedValue(true);
        create.mockImplementation(async (data: Record<string, unknown>) => {
            const row = { ...bookmark, ...data };
            committed.push(row);
            return row;
        });
        insertActivity.mockResolvedValue(undefined);
        listingFindOne.mockResolvedValue({
            id: bookmark.entityId,
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            deletedAt: null
        });
        service = new UserBookmarkService(
            { logger: createLoggerMock() },
            { create, findOne } as unknown as UserBookmarkModel,
            { insertActivity } as unknown as EntityFavoriteActivityModel,
            {
                accommodation: { findOne: listingFindOne },
                venue: { findOne: listingFindOne },
                experience: { findOne: listingFindOne }
            } as unknown as ListingModels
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

    it('refuses an accommodation deleted while the save waited for it (HOS-4052)', async () => {
        shareListing.mockResolvedValue(false);
        const input = createUserBookmarkInput({
            userId: bookmark.userId,
            entityId: bookmark.entityId,
            entityType: EntityTypeEnum.ACCOMMODATION
        });

        const result = await service.createRecordingFavoriteActivity(actor, input, 'acct-key');

        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(shareListing).toHaveBeenCalledWith({ tx: TX, accommodationId: bookmark.entityId });
        expect(create).not.toHaveBeenCalled();
        expect(insertActivity).not.toHaveBeenCalled();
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

    it('rolls the bookmark back when the activity insert fails: no bookmark without its activity', async () => {
        insertActivity.mockRejectedValue(new Error('activity insert failed'));
        const input = createUserBookmarkInput({
            userId: bookmark.userId,
            entityId: bookmark.entityId,
            entityType: EntityTypeEnum.ACCOMMODATION
        });

        const outcome = await service
            .createRecordingFavoriteActivity(actor, input, 'acct-key')
            .catch((error: unknown) => ({ error }));

        expect('error' in outcome && outcome.error).toBeTruthy();
        expect(create).toHaveBeenCalledOnce();
        // The create ran, yet nothing persisted: the transaction was rolled back.
        expect(committed).toHaveLength(0);
    });

    it('takes a per-(user, entity) lock and re-checks inside the transaction (concurrent saves)', async () => {
        const input = createUserBookmarkInput({
            userId: bookmark.userId,
            entityId: bookmark.entityId,
            entityType: EntityTypeEnum.VENUE
        });

        await service.createRecordingFavoriteActivity(actor, input, 'acct-key');

        expect(executeLock).toHaveBeenCalledOnce();
        expect(findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: bookmark.userId,
                entityId: bookmark.entityId,
                deletedAt: null
            }),
            TX
        );
    });

    it('writes neither a second bookmark nor activity when the loser of a race finds the winner', async () => {
        const winner = { ...bookmark, id: 'winner' };
        findOne.mockResolvedValue(winner);
        const input = createUserBookmarkInput({
            userId: bookmark.userId,
            entityId: bookmark.entityId,
            entityType: EntityTypeEnum.EXPERIENCE
        });

        const result = await service.createRecordingFavoriteActivity(actor, input, 'acct-key');

        expect(result.data).toEqual(winner);
        expect(create).not.toHaveBeenCalled();
        expect(insertActivity).not.toHaveBeenCalled();
        expect(committed).toHaveLength(0);
    });

    describe('listing must exist and be public (HOS-2935)', () => {
        const rejected = [
            ['does not exist', null],
            [
                'is soft-deleted',
                { publicationStatus: PublicationStatusEnum.PUBLISHED, deletedAt: new Date() }
            ],
            ['is a draft', { publicationStatus: PublicationStatusEnum.DRAFT, deletedAt: null }],
            [
                'is unpublished by billing',
                {
                    publicationStatus: PublicationStatusEnum.UNPUBLISHED_BY_BILLING,
                    deletedAt: null
                }
            ],
            ['is purged', { publicationStatus: PublicationStatusEnum.PURGED, deletedAt: null }]
        ] as const;

        it.each(
            rejected.flatMap(([label, row]) =>
                [EntityTypeEnum.ACCOMMODATION, EntityTypeEnum.VENUE, EntityTypeEnum.EXPERIENCE].map(
                    (entityType) => [label, entityType, row] as const
                )
            )
        )('answers NOT_FOUND and writes nothing when the listing %s (%s)', async (_label, entityType, row) => {
            listingFindOne.mockResolvedValue(row);
            const input = createUserBookmarkInput({
                userId: bookmark.userId,
                entityId: bookmark.entityId,
                entityType
            });

            const result = await service.createRecordingFavoriteActivity(actor, input, 'acct-key');

            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(result.data).toBeUndefined();
            expect(create).not.toHaveBeenCalled();
            expect(insertActivity).not.toHaveBeenCalled();
            expect(committed).toHaveLength(0);
        });
    });
});
