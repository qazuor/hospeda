/**
 * @fileoverview The owner's reply to a review of their venue or experience
 * (HOS-2707), one parametrized suite over both verticals.
 *
 * Pins what the accommodation suite pins: ownership is derived from the listing
 * row and every refusal answers NOT_FOUND (never FORBIDDEN); the reply publishes
 * at once and only the content filter holds it as PENDING; an edit re-runs the
 * filter and never lifts an admin rejection; a deleted reply frees the slot.
 */
import { ModerationStatusEnum, PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@repo/content-moderation', () => ({
    moderateText: vi.fn(async () => ({ score: 0, degraded: false }))
}));

vi.mock('../../../src/services/contentModeration/get-threshold-for-context.js', () => ({
    getThresholdForContext: vi.fn(async () => ({
        context: 'review',
        pending: 0.5,
        reject: 0.85,
        source: 'code-constants'
    }))
}));

vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: vi.fn(() => ({ scheduleRevalidation: vi.fn() }))
}));

import { moderateText } from '@repo/content-moderation';
import {
    ExperienceReviewReplyService,
    VenueReviewReplyService
} from '../../../src/services/listingReview/listingReviewReply.verticals';
import { ActorFactoryBuilder } from '../../factories/actorFactory';
import { getMockId } from '../../factories/utilsFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

const mockLogger = createLoggerMock();

const LISTING_ID = getMockId('feature', 'reply-listing');
const REVIEW_ID = getMockId('feature', 'reply-review');
const REPLY_ID = getMockId('feature', 'reply-1');
const OWNER_ID = getMockId('user', 'reply-owner');
const STRANGER_ID = getMockId('user', 'reply-stranger');
const CONTENT = 'Gracias por tu visita, nos alegra que la hayas disfrutado.';

const ownerActor = () => new ActorFactoryBuilder().withId(OWNER_ID).withPermissions([]).build();
const strangerActor = () =>
    new ActorFactoryBuilder().withId(STRANGER_ID).withPermissions([]).build();

interface Options {
    review?: Record<string, unknown> | null;
    listing?: Record<string, unknown> | null;
    liveReply?: Record<string, unknown> | null;
    adminModeratedDeleted?: boolean;
}

const CASES = [
    {
        name: 'venue',
        listingKey: 'venueId',
        moderate: PermissionEnum.VENUE_MODERATE_REVIEW,
        Service: VenueReviewReplyService,
        modelsKey: 'venueModel'
    },
    {
        name: 'experience',
        listingKey: 'experienceId',
        moderate: PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
        Service: ExperienceReviewReplyService,
        modelsKey: 'experienceModel'
    }
] as const;

describe.each(CASES)('$name review reply service', ({
    listingKey,
    moderate,
    Service,
    modelsKey
}) => {
    function buildService(options: Options = {}) {
        const model = createModelMock();
        const reviewModel = createModelMock();
        const listingModel = createModelMock();
        reviewModel.findById = vi.fn(async () =>
            options.review === undefined
                ? {
                      id: REVIEW_ID,
                      [listingKey]: LISTING_ID,
                      userId: STRANGER_ID,
                      title: 'Muy bueno',
                      content: 'Todo excelente',
                      averageRating: 4.5,
                      createdAt: new Date('2026-11-01T00:00:00Z'),
                      lifecycleState: 'ACTIVE',
                      moderationState: ModerationStatusEnum.APPROVED,
                      deletedAt: null
                  }
                : options.review
        );
        listingModel.findById = vi.fn(async () =>
            options.listing === undefined
                ? {
                      id: LISTING_ID,
                      ownerId: OWNER_ID,
                      name: 'Lugar',
                      slug: 'lugar',
                      deletedAt: null
                  }
                : options.listing
        );
        model.findOne = vi.fn(async () => options.liveReply ?? null);
        model.findById = vi.fn(async () => options.liveReply ?? null);
        model.create = vi.fn(async (data: Record<string, unknown>) => ({ id: REPLY_ID, ...data }));
        model.update = vi.fn(async (_w: unknown, data: Record<string, unknown>) => ({
            id: REPLY_ID,
            reviewId: REVIEW_ID,
            ...data
        }));
        model.softDelete = vi.fn(async () => 1);
        const extra = model as unknown as Record<string, unknown>;
        extra.hasAdminModeratedDeletedReply = vi.fn(
            async () => options.adminModeratedDeleted ?? false
        );
        extra.findReceivedByListing = vi.fn(async () => ({ items: [], total: 0 }));
        extra.findReceivedByOwner = vi.fn(async () => ({ items: [], total: 0 }));
        extra.findPublicByReviewIds = vi.fn(async () => [
            { reviewId: REVIEW_ID, content: 'Hola', createdAt: new Date(), editedAt: null }
        ]);

        const service = new (
            Service as new (
                c: unknown,
                m: unknown
            ) => InstanceType<typeof Service>
        )({ logger: mockLogger }, { model, reviewModel, [modelsKey]: listingModel });
        return { service, model, reviewModel, listingModel };
    }

    const arg = (mock: unknown, call = 0, pos = 0) =>
        (mock as { mock: { calls: unknown[][] } }).mock.calls[call]?.[pos] as Record<
            string,
            unknown
        >;
    const input = (extra: Record<string, unknown> = {}) => ({
        listingId: LISTING_ID,
        reviewId: REVIEW_ID,
        content: CONTENT,
        actor: ownerActor(),
        ...extra
    });

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(moderateText).mockResolvedValue({ score: 0, degraded: false } as never);
    });

    describe('respond', () => {
        it('publishes a clean reply at once as APPROVED', async () => {
            const { service, model } = buildService();
            const result = await service.respond(input());
            expect(result.error).toBeUndefined();
            const created = arg(model.create);
            expect(created.moderationState).toBe(ModerationStatusEnum.APPROVED);
            expect(created.reviewId).toBe(REVIEW_ID);
            expect(created.authorUserId).toBe(OWNER_ID);
        });

        it('holds a flagged reply as PENDING', async () => {
            vi.mocked(moderateText).mockResolvedValue({ score: 0.9, degraded: false } as never);
            const { service, model } = buildService();
            await service.respond(input());
            expect(arg(model.create).moderationState).toBe(ModerationStatusEnum.PENDING);
        });

        it('holds the reply for a human when an admin moderated a deleted one', async () => {
            const { service, model } = buildService({ adminModeratedDeleted: true });
            await service.respond(input());
            expect(arg(model.create).moderationState).toBe(ModerationStatusEnum.PENDING);
        });

        it('answers NOT_FOUND (never FORBIDDEN) for a foreign listing', async () => {
            const { service, model } = buildService();
            const result = await service.respond(input({ actor: strangerActor() }));
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(model.create).not.toHaveBeenCalled();
        });

        it('answers NOT_FOUND for a review of a different listing', async () => {
            const { service } = buildService({
                review: {
                    id: REVIEW_ID,
                    [listingKey]: getMockId('feature', 'other'),
                    lifecycleState: 'ACTIVE',
                    moderationState: ModerationStatusEnum.APPROVED,
                    deletedAt: null
                }
            });
            expect((await service.respond(input())).error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        });

        it('answers NOT_FOUND for a review that is not public yet (PENDING)', async () => {
            const { service } = buildService({
                review: {
                    id: REVIEW_ID,
                    [listingKey]: LISTING_ID,
                    lifecycleState: 'ACTIVE',
                    moderationState: ModerationStatusEnum.PENDING,
                    deletedAt: null
                }
            });
            expect((await service.respond(input())).error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        });

        it('answers NOT_FOUND for a missing review and for a deleted listing', async () => {
            expect(
                (await buildService({ review: null }).service.respond(input())).error?.code
            ).toBe(ServiceErrorCode.NOT_FOUND);
            expect(
                (
                    await buildService({
                        listing: { id: LISTING_ID, ownerId: OWNER_ID, deletedAt: new Date() }
                    }).service.respond(input())
                ).error?.code
            ).toBe(ServiceErrorCode.NOT_FOUND);
        });

        it('answers ALREADY_EXISTS when the review already has a live reply', async () => {
            const { service, model } = buildService({ liveReply: { id: REPLY_ID } });
            const result = await service.respond(input());
            expect(result.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
            expect(model.create).not.toHaveBeenCalled();
        });

        it('turns a unique violation (race loser) into ALREADY_EXISTS', async () => {
            const { service, model } = buildService();
            model.create = vi.fn(async () => {
                throw Object.assign(new Error('dup'), { code: '23505' });
            });
            expect((await service.respond(input())).error?.code).toBe(
                ServiceErrorCode.ALREADY_EXISTS
            );
        });

        it('rejects a blank reply as a validation error', async () => {
            const { service } = buildService();
            expect((await service.respond(input({ content: '   ' }))).error?.code).toBe(
                ServiceErrorCode.VALIDATION_ERROR
            );
        });
    });

    describe('prepareReply', () => {
        it('returns the preview data and writes nothing', async () => {
            const { service, model } = buildService();
            const result = await service.prepareReply({
                listingId: LISTING_ID,
                reviewId: REVIEW_ID,
                actor: ownerActor()
            });
            expect(result.data?.listingName).toBe('Lugar');
            expect(result.data?.review.reviewerId).toBe(STRANGER_ID);
            expect(model.create).not.toHaveBeenCalled();
        });

        it('refuses a foreign listing with NOT_FOUND', async () => {
            const { service } = buildService();
            const result = await service.prepareReply({
                listingId: LISTING_ID,
                reviewId: REVIEW_ID,
                actor: strangerActor()
            });
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        });
    });

    describe('assertAnswerable', () => {
        const ids = (actor = ownerActor()) => ({
            listingId: LISTING_ID,
            reviewId: REVIEW_ID,
            actor
        });

        it('accepts an own, public review, even when it already has a reply', async () => {
            const { service, model } = buildService({ liveReply: { id: REPLY_ID } });
            const result = await service.assertAnswerable(ids());
            expect(result.data).toEqual({ answerable: true });
            expect(model.create).not.toHaveBeenCalled();
        });

        it('answers NOT_FOUND for a foreign listing, a missing review and a non-public one', async () => {
            expect(
                (await buildService().service.assertAnswerable(ids(strangerActor()))).error?.code
            ).toBe(ServiceErrorCode.NOT_FOUND);
            expect(
                (await buildService({ review: null }).service.assertAnswerable(ids())).error?.code
            ).toBe(ServiceErrorCode.NOT_FOUND);
            const pending = buildService({
                review: {
                    id: REVIEW_ID,
                    [listingKey]: LISTING_ID,
                    lifecycleState: 'ACTIVE',
                    moderationState: ModerationStatusEnum.PENDING,
                    deletedAt: null
                }
            });
            expect((await pending.service.assertAnswerable(ids())).error?.code).toBe(
                ServiceErrorCode.NOT_FOUND
            );
        });
    });

    describe('editReply', () => {
        it('rewrites the live reply, marks it edited and re-runs the filter', async () => {
            const { service, model } = buildService({
                liveReply: { id: REPLY_ID, moderationState: ModerationStatusEnum.APPROVED }
            });
            const result = await service.editReply(input({ content: 'Texto nuevo' }));
            expect(result.error).toBeUndefined();
            const patch = arg(model.update, 0, 1);
            expect(patch.content).toBe('Texto nuevo');
            expect(patch.editedAt).toBeInstanceOf(Date);
            expect(patch.moderationState).toBe(ModerationStatusEnum.APPROVED);
        });

        it('never lifts an admin rejection', async () => {
            const { service, model } = buildService({
                liveReply: { id: REPLY_ID, moderationState: ModerationStatusEnum.REJECTED }
            });
            await service.editReply(input());
            expect(arg(model.update, 0, 1).moderationState).toBe(ModerationStatusEnum.REJECTED);
        });

        it('answers NOT_FOUND (never FORBIDDEN) when the live reply vanishes under the update', async () => {
            const { service, model } = buildService({
                liveReply: { id: REPLY_ID, moderationState: ModerationStatusEnum.APPROVED }
            });
            model.update = vi.fn(async () => null);
            const result = await service.editReply(input());
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        });

        it('answers NOT_FOUND when there is no live reply', async () => {
            const { service } = buildService();
            expect((await service.editReply(input())).error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        });
    });

    describe('deleteReply', () => {
        it('soft-deletes the live reply', async () => {
            const { service, model } = buildService({ liveReply: { id: REPLY_ID } });
            const result = await service.deleteReply({
                listingId: LISTING_ID,
                reviewId: REVIEW_ID,
                actor: ownerActor()
            });
            expect(result.data).toEqual({ deleted: true });
            expect(arg(model.softDelete)).toEqual({ id: REPLY_ID });
        });

        it('answers NOT_FOUND for a foreign listing and deletes nothing', async () => {
            const { service, model } = buildService({ liveReply: { id: REPLY_ID } });
            const result = await service.deleteReply({
                listingId: LISTING_ID,
                reviewId: REVIEW_ID,
                actor: strangerActor()
            });
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(model.softDelete).not.toHaveBeenCalled();
        });
    });

    describe('listReceived', () => {
        it('lists the reviews of an owned listing', async () => {
            const { service, model } = buildService();
            const result = await service.listReceived({
                listingId: LISTING_ID,
                actor: ownerActor(),
                unanswered: true
            });
            expect(result.error).toBeUndefined();
            const finder = (model as unknown as Record<string, unknown>).findReceivedByListing;
            expect(arg(finder).listingId).toBe(LISTING_ID);
            expect(arg(finder).unanswered).toBe(true);
        });

        it('answers NOT_FOUND for a listing the actor does not own, without querying', async () => {
            const { service, model } = buildService();
            const result = await service.listReceived({
                listingId: LISTING_ID,
                actor: strangerActor()
            });
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
            const finder = (model as unknown as Record<string, unknown>).findReceivedByListing;
            expect(finder).not.toHaveBeenCalled();
        });
    });

    describe('listReceivedByOwner (HOS-3050)', () => {
        it('scopes the query to the ACTOR as owner, never to a caller-supplied id', async () => {
            const { service, model } = buildService();

            const result = await service.listReceivedByOwner({
                actor: strangerActor(),
                page: 2,
                pageSize: 5,
                unanswered: true
            });

            expect(result.error).toBeUndefined();
            const finder = (model as unknown as Record<string, unknown>).findReceivedByOwner;
            expect(arg(finder)).toEqual({
                ownerId: STRANGER_ID,
                unanswered: true,
                page: 2,
                pageSize: 5
            });
        });

        it('defaults to page 1 of 10, all reviews', async () => {
            const { service, model } = buildService();

            await service.listReceivedByOwner({ actor: ownerActor() });

            const finder = (model as unknown as Record<string, unknown>).findReceivedByOwner;
            expect(arg(finder)).toEqual({
                ownerId: OWNER_ID,
                unanswered: false,
                page: 1,
                pageSize: 10
            });
        });

        it('returns what the model found', async () => {
            const { service, model } = buildService();
            const row = { id: REVIEW_ID, listingId: LISTING_ID, listingName: 'Lugar' };
            (model as unknown as Record<string, ReturnType<typeof vi.fn>>).findReceivedByOwner =
                vi.fn(async () => ({ items: [row], total: 1 }));

            const result = await service.listReceivedByOwner({ actor: ownerActor() });

            expect(result.data).toEqual({ items: [row], total: 1 });
        });
    });

    describe('getPublicRepliesByReviewIds', () => {
        it('answers an empty map without a query when the page has no reviews', async () => {
            const { service, model } = buildService();
            const map = await service.getPublicRepliesByReviewIds({ reviewIds: [] });
            expect(map.size).toBe(0);
            expect(
                (model as unknown as { findPublicByReviewIds: unknown }).findPublicByReviewIds
            ).not.toHaveBeenCalled();
        });

        it('keys the public replies by review id', async () => {
            const { service } = buildService();
            const map = await service.getPublicRepliesByReviewIds({ reviewIds: [REVIEW_ID] });
            expect(map.get(REVIEW_ID)?.content).toBe('Hola');
        });
    });

    describe('moderateReply', () => {
        const adminWith = (permissions: PermissionEnum[]) =>
            new ActorFactoryBuilder().withPermissions(permissions).build();

        it('refuses an actor without the vertical moderate permission', async () => {
            const { service, model } = buildService({
                liveReply: { id: REPLY_ID, reviewId: REVIEW_ID }
            });
            const result = await service.moderateReply({
                id: REPLY_ID,
                decision: ModerationStatusEnum.REJECTED,
                actor: adminWith([PermissionEnum.ACCOMMODATION_REVIEW_MODERATE])
            });
            expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
            expect(model.update).not.toHaveBeenCalled();
        });

        it('records the decision, the moderator and the reason', async () => {
            const { service, model } = buildService({
                liveReply: { id: REPLY_ID, reviewId: REVIEW_ID }
            });
            const actor = adminWith([moderate]);
            const result = await service.moderateReply({
                id: REPLY_ID,
                decision: ModerationStatusEnum.REJECTED,
                reason: 'ofensivo',
                actor
            });
            expect(result.error).toBeUndefined();
            const patch = arg(model.update, 0, 1);
            expect(patch.moderationState).toBe(ModerationStatusEnum.REJECTED);
            expect(patch.moderatedById).toBe(actor.id);
            expect(patch.moderationReason).toBe('ofensivo');
        });

        it('answers NOT_FOUND for a missing reply', async () => {
            const { service } = buildService();
            const result = await service.moderateReply({
                id: REPLY_ID,
                decision: ModerationStatusEnum.APPROVED,
                actor: adminWith([moderate])
            });
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        });
    });
});
