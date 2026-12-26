/**
 * Tests for DestinationReviewService moderation features (SPEC-166).
 *
 * Covers:
 *  - T-013: _beforeCreate wires content-moderation → moderationState
 *  - T-015: moderateReview (approve / reject / permission-denied / not-found)
 *  - T-017: getPendingCount (count correctness / permission denial)
 *
 * Strategy: we mock @repo/db so that when DestinationReviewService creates
 * `new DestinationReviewModel()` it receives our mock, and mock related services
 * to prevent DB calls in lifecycle hooks.
 */

// ---- MUST be first — vi.mock is hoisted by vitest -------------------------

vi.mock('@repo/content-moderation', () => ({
    moderateText: vi.fn()
}));

vi.mock('../../../src/services/contentModeration/get-threshold-for-context.js', () => ({
    getThresholdForContext: vi.fn().mockResolvedValue({
        context: 'review',
        pending: 0.5,
        reject: 0.85,
        source: 'code-constants'
    })
}));

const mockModel = {
    findById: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    applyModeration: vi.fn(),
    count: vi.fn(),
    findAll: vi.fn(),
    findAllWithUser: vi.fn(),
    softDelete: vi.fn(),
    hardDelete: vi.fn(),
    restore: vi.fn()
};

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        DestinationReviewModel: vi.fn(function () {
            return mockModel;
        }),
        DestinationModel: vi.fn(function () {
            return {
                findById: vi.fn(),
                findOne: vi.fn(),
                create: vi.fn(),
                update: vi.fn(),
                count: vi.fn(),
                findAll: vi.fn()
            };
        })
    };
});

vi.mock('../../../src/services/destination/destination.service.js', () => ({
    DestinationService: vi.fn(function () {
        return {
            updateStatsFromReview: vi.fn().mockResolvedValue(undefined),
            getById: vi.fn()
        };
    })
}));

vi.mock('../../../src/utils/transaction.js', () => ({
    withServiceTransaction: vi.fn(
        async (fn: (ctx: Record<string, unknown>) => Promise<unknown>) => {
            return fn({ tx: undefined, hookState: {} });
        }
    )
}));

vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: vi.fn(() => null)
}));

// ---------------------------------------------------------------------------

import * as contentModeration from '@repo/content-moderation';
import type { DestinationReview } from '@repo/schemas';
import { ModerationStatusEnum, PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as getThresholdModule from '../../../src/services/contentModeration/get-threshold-for-context.js';
import { DestinationReviewService } from '../../../src/services/destinationReview/destinationReview.service';
import type { ServiceConfig } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { getMockId } from '../../factories/utilsFactory';
import { expectSuccess } from '../../helpers/assertions';
import { asMock } from '../../utils/test-utils';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const CLEAN_RESULT: contentModeration.ModerationResult = {
    score: 0,
    categories: Object.freeze({
        spam: 0,
        sexual: 0,
        violence: 0,
        hate: 0,
        harassment: 0,
        other: 0
    }),
    matchedTerms: Object.freeze([]),
    degraded: false
};

const BLOCKED_RESULT: contentModeration.ModerationResult = {
    score: 1.0,
    categories: Object.freeze({
        spam: 0,
        sexual: 0,
        violence: 0,
        hate: 0,
        harassment: 0,
        other: 1.0
    }),
    matchedTerms: Object.freeze(['badword']),
    degraded: false
};

function makeReview(overrides: Partial<DestinationReview> = {}): DestinationReview {
    return {
        id: getMockId('destinationReview'),
        userId: getMockId('user'),
        destinationId: getMockId('destination'),
        title: 'Nice destination',
        content: 'Enjoyed the visit.',
        rating: {
            landscape: 5,
            attractions: 5,
            accessibility: 5,
            safety: 5,
            cleanliness: 5,
            hospitality: 5,
            culturalOffer: 5,
            gastronomy: 5,
            affordability: 5,
            nightlife: 5,
            infrastructure: 5,
            environmentalCare: 5,
            wifiAvailability: 5,
            shopping: 5,
            beaches: 5,
            greenSpaces: 5,
            localEvents: 5,
            weatherSatisfaction: 5
        },
        averageRating: 5,
        moderationState: ModerationStatusEnum.PENDING,
        moderatedById: null,
        moderatedAt: null,
        moderationReason: null,
        lifecycleState: 'ACTIVE' as DestinationReview['lifecycleState'],
        isVerified: false,
        isPublished: false,
        isRecommended: true,
        wouldVisitAgain: true,
        helpfulVotes: 0,
        totalVotes: 0,
        hasOwnerResponse: false,
        isBusinessTravel: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
        createdById: null,
        updatedById: null,
        deletedById: null,
        adminInfo: undefined,
        ...overrides
    } as unknown as DestinationReview;
}

function makeModeratorActor() {
    return createActor({
        id: getMockId('user'),
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.DESTINATION_REVIEW_MODERATE]
    });
}

function makeUnprivilegedActor() {
    return createActor({
        id: getMockId('user'),
        roles: [RoleEnum.USER],
        permissions: []
    });
}

function makeService(): DestinationReviewService {
    return new DestinationReviewService({
        logger: undefined as unknown as ServiceConfig['logger']
    });
}

// ---------------------------------------------------------------------------
// T-013: _beforeCreate — content-moderation wiring
// ---------------------------------------------------------------------------

describe('DestinationReviewService — _beforeCreate content-moderation wiring (T-013)', () => {
    let service: DestinationReviewService;

    const baseCreateInput = {
        userId: getMockId('user') as DestinationReview['userId'],
        destinationId: getMockId('destination') as DestinationReview['destinationId'],
        rating: {
            landscape: 5,
            attractions: 5,
            accessibility: 5,
            safety: 5,
            cleanliness: 5,
            hospitality: 5,
            culturalOffer: 5,
            gastronomy: 5,
            affordability: 5,
            nightlife: 5,
            infrastructure: 5,
            environmentalCare: 5,
            wifiAvailability: 5,
            shopping: 5,
            beaches: 5,
            greenSpaces: 5,
            localEvents: 5,
            weatherSatisfaction: 5
        },
        lifecycleState: 'ACTIVE' as DestinationReview['lifecycleState'],
        isVerified: false,
        isPublished: false,
        isRecommended: true,
        wouldVisitAgain: true,
        helpfulVotes: 0,
        totalVotes: 0,
        hasOwnerResponse: false,
        isBusinessTravel: false
    } satisfies Partial<DestinationReview>;

    beforeEach(() => {
        vi.clearAllMocks();
        service = makeService();
    });

    it('sets moderationState = PENDING for a clean destination review (entity default)', async () => {
        asMock(contentModeration.moderateText).mockResolvedValue(CLEAN_RESULT);

        const result = await (
            service as unknown as {
                _beforeCreate: (
                    data: DestinationReview,
                    actor: unknown,
                    ctx: unknown
                ) => Promise<Partial<DestinationReview>>;
            }
        )._beforeCreate(
            {
                ...baseCreateInput,
                title: 'Nice place',
                content: 'Enjoyed the visit.'
            } as unknown as DestinationReview,
            createActor({ permissions: [PermissionEnum.DESTINATION_REVIEW_CREATE] }),
            {}
        );

        // Destination default: PENDING (unverified entity type)
        expect(result.moderationState).toBe(ModerationStatusEnum.PENDING);
    });

    it('sets moderationState = PENDING when content-moderation returns a hit', async () => {
        asMock(contentModeration.moderateText).mockResolvedValue(BLOCKED_RESULT);

        const result = await (
            service as unknown as {
                _beforeCreate: (
                    data: DestinationReview,
                    actor: unknown,
                    ctx: unknown
                ) => Promise<Partial<DestinationReview>>;
            }
        )._beforeCreate(
            {
                ...baseCreateInput,
                title: 'Contains badword',
                content: 'Blocked content here.'
            } as unknown as DestinationReview,
            createActor({ permissions: [PermissionEnum.DESTINATION_REVIEW_CREATE] }),
            {}
        );

        expect(result.moderationState).toBe(ModerationStatusEnum.PENDING);
    });

    it('uses DB-backed threshold: score 0.6 with threshold 0.8 → still PENDING (destination default)', async () => {
        // Even below the elevated threshold, destinations default to PENDING.
        // This test verifies getThresholdForContext is called and passed through.
        const gradedResult: contentModeration.ModerationResult = {
            score: 0.6,
            categories: Object.freeze({
                spam: 0,
                sexual: 0,
                violence: 0,
                hate: 0,
                harassment: 0,
                other: 0.6
            }),
            matchedTerms: Object.freeze([]),
            degraded: false
        };
        asMock(contentModeration.moderateText).mockResolvedValue(gradedResult);
        asMock(getThresholdModule.getThresholdForContext).mockResolvedValue({
            context: 'review',
            pending: 0.8,
            reject: 0.95,
            source: 'row' as const
        });

        const result = await (
            service as unknown as {
                _beforeCreate: (
                    data: DestinationReview,
                    actor: unknown,
                    ctx: unknown
                ) => Promise<Partial<DestinationReview>>;
            }
        )._beforeCreate(
            {
                ...baseCreateInput,
                title: 'Borderline review',
                content: 'Moderate content.'
            } as unknown as DestinationReview,
            createActor({ permissions: [PermissionEnum.DESTINATION_REVIEW_CREATE] }),
            {}
        );

        // destination entity default is PENDING regardless (score < elevated threshold)
        expect(result.moderationState).toBe(ModerationStatusEnum.PENDING);
        expect(asMock(getThresholdModule.getThresholdForContext)).toHaveBeenCalledWith({
            context: 'review'
        });
    });

    it('uses DB-backed threshold: score >= 0.8 threshold → PENDING (content-mod path)', async () => {
        // Verify that when score meets the elevated threshold it is still caught as a hit.
        const gradedResult: contentModeration.ModerationResult = {
            score: 0.9,
            categories: Object.freeze({
                spam: 0,
                sexual: 0,
                violence: 0,
                hate: 0,
                harassment: 0,
                other: 0.9
            }),
            matchedTerms: Object.freeze([]),
            degraded: false
        };
        asMock(contentModeration.moderateText).mockResolvedValue(gradedResult);
        asMock(getThresholdModule.getThresholdForContext).mockResolvedValue({
            context: 'review',
            pending: 0.8,
            reject: 0.95,
            source: 'row' as const
        });

        const result = await (
            service as unknown as {
                _beforeCreate: (
                    data: DestinationReview,
                    actor: unknown,
                    ctx: unknown
                ) => Promise<Partial<DestinationReview>>;
            }
        )._beforeCreate(
            {
                ...baseCreateInput,
                title: 'High-score review',
                content: 'Flagged by graded engine.'
            } as unknown as DestinationReview,
            createActor({ permissions: [PermissionEnum.DESTINATION_REVIEW_CREATE] }),
            {}
        );

        expect(result.moderationState).toBe(ModerationStatusEnum.PENDING);
    });
});

// ---------------------------------------------------------------------------
// T-015: moderateReview — approve / reject / permission-denied / not-found
// ---------------------------------------------------------------------------

describe('DestinationReviewService.moderateReview (T-015)', () => {
    let service: DestinationReviewService;
    let review: DestinationReview;

    beforeEach(() => {
        vi.clearAllMocks();
        asMock(contentModeration.moderateText).mockResolvedValue(CLEAN_RESULT);
        service = makeService();
        review = makeReview({ moderationState: ModerationStatusEnum.PENDING });
    });

    it('approves a PENDING review and returns the updated review', async () => {
        const actor = makeModeratorActor();
        const approved = makeReview({
            moderationState: ModerationStatusEnum.APPROVED,
            moderatedById: actor.id as DestinationReview['moderatedById']
        });

        mockModel.applyModeration.mockResolvedValue({ row: approved, changed: true });
        // Mock recalculateAndUpdateDestinationStats since it uses raw SQL (getDb())
        const recalcMock = vi
            .spyOn(
                service as unknown as {
                    recalculateAndUpdateDestinationStats: (...args: unknown[]) => Promise<void>;
                },
                'recalculateAndUpdateDestinationStats'
            )
            .mockResolvedValue();

        const result = await service.moderateReview({
            id: review.id,
            decision: ModerationStatusEnum.APPROVED,
            actor
        });

        expectSuccess(result);
        expect(result.data?.moderationState).toBe(ModerationStatusEnum.APPROVED);
        expect(mockModel.applyModeration).toHaveBeenCalledWith({
            id: review.id,
            decision: ModerationStatusEnum.APPROVED,
            moderatedById: actor.id,
            reason: undefined,
            expectedState: undefined
        });
        // Approving must re-aggregate public stats (they only count APPROVED).
        expect(recalcMock).toHaveBeenCalledWith(approved.destinationId);
    });

    it('rejects a PENDING review with a reason', async () => {
        const actor = makeModeratorActor();
        const rejected = makeReview({
            moderationState: ModerationStatusEnum.REJECTED,
            moderationReason: 'Spam content'
        });

        mockModel.applyModeration.mockResolvedValue({ row: rejected, changed: true });
        // Mock recalculateAndUpdateDestinationStats since it uses raw SQL (getDb())
        const recalcMock = vi
            .spyOn(
                service as unknown as {
                    recalculateAndUpdateDestinationStats: (...args: unknown[]) => Promise<void>;
                },
                'recalculateAndUpdateDestinationStats'
            )
            .mockResolvedValue();

        const result = await service.moderateReview({
            id: review.id,
            decision: ModerationStatusEnum.REJECTED,
            reason: 'Spam content',
            actor
        });

        expectSuccess(result);
        expect(result.data?.moderationState).toBe(ModerationStatusEnum.REJECTED);
        expect(mockModel.applyModeration).toHaveBeenCalledWith(
            expect.objectContaining({ id: review.id, reason: 'Spam content' })
        );
        // Rejecting must also re-aggregate (a previously APPROVED review may drop out).
        expect(recalcMock).toHaveBeenCalledWith(rejected.destinationId);
    });

    it('returns FORBIDDEN when actor lacks DESTINATION_REVIEW_MODERATE', async () => {
        const actor = makeUnprivilegedActor();

        const result = await service.moderateReview({
            id: review.id,
            decision: ModerationStatusEnum.APPROVED,
            actor
        });

        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(mockModel.applyModeration).not.toHaveBeenCalled();
    });

    it('returns NOT_FOUND when review does not exist', async () => {
        const actor = makeModeratorActor();
        mockModel.applyModeration.mockResolvedValue(null);

        const result = await service.moderateReview({
            id: getMockId('destinationReview'),
            decision: ModerationStatusEnum.APPROVED,
            actor
        });

        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('does NOT mutate lifecycleState when rejecting a review (spec §3.4)', async () => {
        const actor = makeModeratorActor();
        const rejected = makeReview({
            moderationState: ModerationStatusEnum.REJECTED,
            lifecycleState: 'ACTIVE' as DestinationReview['lifecycleState']
        });

        mockModel.applyModeration.mockResolvedValue({ row: rejected, changed: true });

        await service.moderateReview({
            id: review.id,
            decision: ModerationStatusEnum.REJECTED,
            actor
        });

        const payload = mockModel.applyModeration.mock.calls[0]?.[0] ?? {};
        expect(Object.keys(payload)).not.toContain('lifecycleState');
        expect(mockModel.update).not.toHaveBeenCalled();
    });

    it('reports a conflict with its state, and no side effect, when expectedState is stale', async () => {
        const actor = makeModeratorActor();
        const current = makeReview({ moderationState: ModerationStatusEnum.REJECTED });
        mockModel.applyModeration.mockResolvedValue({ row: current, changed: false });
        const recalcMock = vi
            .spyOn(
                service as unknown as {
                    recalculateAndUpdateDestinationStats: (...args: unknown[]) => Promise<void>;
                },
                'recalculateAndUpdateDestinationStats'
            )
            .mockResolvedValue();

        const result = await service.moderateReview({
            id: review.id,
            decision: ModerationStatusEnum.APPROVED,
            expectedState: ModerationStatusEnum.PENDING,
            actor
        });

        expect(result.error).toEqual({
            code: ServiceErrorCode.ALREADY_EXISTS,
            message: 'Moderation already resolved',
            details: { currentState: ModerationStatusEnum.REJECTED },
            reason: 'MODERATION_ALREADY_RESOLVED'
        });
        expect(recalcMock).not.toHaveBeenCalled();
    });

    it('without expectedState, an already-decided review answers as is with transitioned false', async () => {
        const actor = makeModeratorActor();
        const current = makeReview({ moderationState: ModerationStatusEnum.APPROVED });
        mockModel.applyModeration.mockResolvedValue({ row: current, changed: false });

        const result = await service.moderateReviewWithOutcome({
            id: review.id,
            decision: ModerationStatusEnum.APPROVED,
            actor
        });

        expectSuccess(result);
        expect(result.data).toEqual({ review: current, transitioned: false });
    });
});

// ---------------------------------------------------------------------------
// T-017: getPendingCount
// ---------------------------------------------------------------------------

describe('DestinationReviewService.getPendingCount (T-017)', () => {
    let service: DestinationReviewService;

    beforeEach(() => {
        vi.clearAllMocks();
        asMock(contentModeration.moderateText).mockResolvedValue(CLEAN_RESULT);
        service = makeService();
    });

    it('returns the count of PENDING destination reviews', async () => {
        const actor = makeModeratorActor();
        mockModel.count.mockResolvedValue(3);

        const result = await service.getPendingCount({ actor });

        expectSuccess(result);
        expect(result.data?.count).toBe(3);
        expect(mockModel.count).toHaveBeenCalledWith({
            moderationState: ModerationStatusEnum.PENDING,
            deletedAt: null
        });
    });

    it('returns FORBIDDEN when actor lacks DESTINATION_REVIEW_MODERATE', async () => {
        const actor = makeUnprivilegedActor();

        const result = await service.getPendingCount({ actor });

        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(mockModel.count).not.toHaveBeenCalled();
    });

    it('returns 0 when there are no pending destination reviews', async () => {
        const actor = makeModeratorActor();
        mockModel.count.mockResolvedValue(0);

        const result = await service.getPendingCount({ actor });

        expectSuccess(result);
        expect(result.data?.count).toBe(0);
    });
});
