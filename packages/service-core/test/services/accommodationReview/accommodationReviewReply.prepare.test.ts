/**
 * @fileoverview `AccommodationReviewReplyService.prepareReply` (HOS-2926): the
 * side-effect-free dry run behind the assistant's `reply_review` preview.
 *
 * Pins three things: every refusal is the SAME uniform NOT_FOUND `respond`
 * gives (a missing, hidden, foreign or wrong-accommodation review cannot be
 * told apart); a review with a live reply answers ALREADY_EXISTS before any
 * token can be issued; and nothing is written, filtered or revalidated.
 */
import type {
    AccommodationModel,
    AccommodationReviewModel,
    AccommodationReviewReplyModel
} from '@repo/db';
import { LifecycleStatusEnum, ModerationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@repo/content-moderation', () => ({
    moderateText: vi.fn(async () => ({ score: 0, degraded: false }))
}));

const scheduleRevalidation = vi.fn();
vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: vi.fn(() => ({ scheduleRevalidation }))
}));

import { moderateText } from '@repo/content-moderation';
import { AccommodationReviewReplyService } from '../../../src/services/accommodationReview/accommodationReviewReply.service';
import { ActorFactoryBuilder } from '../../factories/actorFactory';
import { getMockId } from '../../factories/utilsFactory';
import { createLoggerMock, createModelMock } from '../../utils/modelMockFactory';

const ACCOMMODATION_ID = getMockId('accommodation', 'prepare-acc');
const OTHER_ACCOMMODATION_ID = getMockId('accommodation', 'prepare-other-acc');
const REVIEW_ID = getMockId('feature', 'prepare-review');
const OWNER_ID = getMockId('user', 'prepare-owner');
const STRANGER_ID = getMockId('user', 'prepare-stranger');
const REVIEWER_ID = getMockId('user', 'prepare-reviewer');
const CREATED_AT = new Date('2026-12-03T13:15:00.000Z');

const actorWithId = (id: string) =>
    new ActorFactoryBuilder().withId(id).withPermissions([]).build();

const VISIBLE_REVIEW = {
    id: REVIEW_ID,
    accommodationId: ACCOMMODATION_ID,
    userId: REVIEWER_ID,
    title: 'Check in lento',
    content: 'Tardaron mucho en el check in',
    averageRating: '2.5',
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    moderationState: ModerationStatusEnum.APPROVED,
    deletedAt: null,
    createdAt: CREATED_AT
};

function buildService(
    options: {
        review?: Record<string, unknown> | null;
        accommodation?: Record<string, unknown> | null;
        liveReply?: Record<string, unknown> | null;
    } = {}
) {
    const model = createModelMock();
    const reviewModel = createModelMock();
    const accommodationModel = createModelMock();
    reviewModel.findById = vi.fn(async () =>
        options.review === undefined ? VISIBLE_REVIEW : options.review
    );
    accommodationModel.findById = vi.fn(async () =>
        options.accommodation === undefined
            ? { id: ACCOMMODATION_ID, ownerId: OWNER_ID, name: 'Cabañas del Río', deletedAt: null }
            : options.accommodation
    );
    model.findOne = vi.fn(async () => options.liveReply ?? null);
    model.create = vi.fn();
    model.update = vi.fn();
    model.softDelete = vi.fn();
    const service = new AccommodationReviewReplyService(
        { logger: createLoggerMock() },
        {
            model: model as unknown as AccommodationReviewReplyModel,
            reviewModel: reviewModel as unknown as AccommodationReviewModel,
            accommodationModel: accommodationModel as unknown as AccommodationModel
        }
    );
    return { service, model };
}

const input = (extra: Record<string, unknown> = {}) => ({
    accommodationId: ACCOMMODATION_ID,
    reviewId: REVIEW_ID,
    actor: actorWithId(OWNER_ID),
    ...extra
});

beforeEach(() => {
    vi.clearAllMocks();
});

describe('AccommodationReviewReplyService.prepareReply', () => {
    it('answers the accommodation name and the review frame for an answerable review', async () => {
        // Arrange
        const { service } = buildService();

        // Act
        const result = await service.prepareReply(input());

        // Assert
        expect(result.error).toBeUndefined();
        expect(result.data).toEqual({
            accommodationName: 'Cabañas del Río',
            review: {
                id: REVIEW_ID,
                reviewerId: REVIEWER_ID,
                title: 'Check in lento',
                content: 'Tardaron mucho en el check in',
                averageRating: 2.5,
                createdAt: CREATED_AT
            }
        });
    });

    it('writes nothing, runs no content filter and schedules no revalidation', async () => {
        // Arrange
        const { service, model } = buildService();

        // Act
        await service.prepareReply(input());

        // Assert
        expect(model.create).not.toHaveBeenCalled();
        expect(model.update).not.toHaveBeenCalled();
        expect(model.softDelete).not.toHaveBeenCalled();
        expect(moderateText).not.toHaveBeenCalled();
        expect(scheduleRevalidation).not.toHaveBeenCalled();
    });

    it('answers ALREADY_EXISTS when the review already has a live reply', async () => {
        // Arrange
        const { service, model } = buildService({ liveReply: { id: 'reply-1' } });

        // Act
        const result = await service.prepareReply(input());

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(model.findOne).toHaveBeenCalledWith(
            { reviewId: REVIEW_ID, deletedAt: null },
            undefined
        );
    });

    const refusals: ReadonlyArray<{
        readonly name: string;
        readonly options: Parameters<typeof buildService>[0];
        readonly extra?: Record<string, unknown>;
    }> = [
        { name: 'a missing review', options: { review: null } },
        {
            name: 'a PENDING review',
            options: {
                review: { ...VISIBLE_REVIEW, moderationState: ModerationStatusEnum.PENDING }
            }
        },
        {
            name: 'a REJECTED review',
            options: {
                review: { ...VISIBLE_REVIEW, moderationState: ModerationStatusEnum.REJECTED }
            }
        },
        {
            name: 'an archived review',
            options: { review: { ...VISIBLE_REVIEW, lifecycleState: LifecycleStatusEnum.ARCHIVED } }
        },
        {
            name: 'a soft-deleted review',
            options: { review: { ...VISIBLE_REVIEW, deletedAt: new Date() } }
        },
        {
            name: 'a review of another accommodation',
            options: {},
            extra: { accommodationId: OTHER_ACCOMMODATION_ID }
        },
        { name: 'a foreign owner', options: {}, extra: { actor: actorWithId(STRANGER_ID) } },
        { name: 'a deleted accommodation', options: { accommodation: null } }
    ];

    it.each(refusals)('answers the uniform NOT_FOUND for $name', async ({ options, extra }) => {
        // Arrange
        const { service } = buildService(options);

        // Act
        const result = await service.prepareReply(input(extra));

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(result.error?.message).toBe('Review not found');
    });
});
