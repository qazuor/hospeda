/**
 * venue.review.service.test.ts
 *
 * Unit tests for VenueReviewService (SPEC-239 T-039).
 *
 * Coverage:
 * - moderateReview: permission gate, NOT_FOUND, approve/reject path,
 *   rating recompute triggered.
 * - getPendingCount: permission gate, count delegation.
 * - listByVenue: returns APPROVED+ACTIVE reviews only.
 * - _beforeCreate: duplicate review prevention (ALREADY_EXISTS), moderationState forced PENDING.
 * - _canCreate: requires authentication.
 * - _canUpdate / _canHardDelete / _canRestore: staff-only gates.
 * - _canSoftDelete: author OR staff may delete.
 *
 * DB interactions are fully mocked — no real DB is touched.
 */

import type { VenueReview } from '@repo/schemas';
import {
    LifecycleStatusEnum,
    ModerationStatusEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    type VenueReviewModerateInput,
    VenueReviewService
} from '../../../src/services/venue/venue.review.service';
import { type Actor, ServiceError } from '../../../src/types';
import * as permissionUtils from '../../../src/utils/permission';

const { mockInitialState, mockSchedule } = vi.hoisted(() => ({
    mockInitialState: vi.fn(),
    mockSchedule: vi.fn()
}));
vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: () => ({ scheduleRevalidation: mockSchedule })
}));
vi.mock('../../../src/services/listing/review-initial-moderation.js', () => ({
    resolveListingReviewInitialState: mockInitialState
}));

type AnyService = any;

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const REVIEW_ID = '00000000-0000-4000-a000-000000000001';
const VENUE_ID = '00000000-0000-4000-a000-000000000002';
const REVIEWER_ID = '00000000-0000-4000-a000-000000000003';
const STAFF_ID = '00000000-0000-4000-a000-000000000004';
const OTHER_USER = '00000000-0000-4000-a000-000000000005';

function makeReview(overrides: Partial<Record<string, unknown>> = {}): VenueReview {
    return {
        id: REVIEW_ID,
        venueId: VENUE_ID,
        userId: REVIEWER_ID,
        overallRating: 4,
        averageRating: 0,
        lifecycleState: LifecycleStatusEnum.ACTIVE,
        moderationState: ModerationStatusEnum.PENDING,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
        ...overrides
    } as VenueReview;
}

const staffActor: Actor = {
    id: STAFF_ID,
    roles: [RoleEnum.ADMIN],
    permissions: [
        PermissionEnum.VENUE_EDIT_ALL,
        PermissionEnum.VENUE_MODERATE_REVIEW,
        PermissionEnum.VENUE_VIEW_ALL
    ]
};

const reviewerActor: Actor = {
    id: REVIEWER_ID,
    roles: [RoleEnum.USER],
    permissions: []
};

const unauthActor: Actor = {
    id: '',
    roles: [RoleEnum.GUEST],
    permissions: []
};

// ---------------------------------------------------------------------------
// Mock model factory for review model
// ---------------------------------------------------------------------------

function makeReviewModel(review: VenueReview | null = null) {
    return {
        entityName: 'venue_review',
        findById: vi.fn().mockResolvedValue(review),
        findOne: vi.fn().mockResolvedValue(null), // default: no duplicate
        findAll: vi
            .fn()
            .mockResolvedValue({ items: review ? [review] : [], total: review ? 1 : 0 }),
        // findAllWithRelations is used by listByVenue (Bug B7b fix)
        findAllWithRelations: vi
            .fn()
            .mockResolvedValue({ items: review ? [review] : [], total: review ? 1 : 0 }),
        create: vi.fn().mockImplementation(async (data: Partial<VenueReview>) => ({
            id: REVIEW_ID,
            ...data
        })),
        update: vi.fn().mockImplementation(async (_where: unknown, data: Partial<VenueReview>) => ({
            id: REVIEW_ID,
            venueId: VENUE_ID,
            ...data
        })),
        applyModeration: vi
            .fn()
            .mockImplementation(async (input: { decision: string }) =>
                review
                    ? { row: { ...review, moderationState: input.decision }, changed: true }
                    : null
            ),
        softDelete: vi.fn().mockResolvedValue(undefined),
        hardDelete: vi.fn().mockResolvedValue(undefined),
        restore: vi.fn().mockResolvedValue(undefined),
        count: vi.fn().mockResolvedValue(3)
    };
}

function makeVenueModel() {
    return {
        findById: vi.fn().mockResolvedValue({
            id: VENUE_ID,
            ownerId: OTHER_USER,
            publicationStatus: PublicationStatusEnum.PUBLISHED
        }),
        update: vi.fn().mockResolvedValue({ id: VENUE_ID, averageRating: 4.0 })
    };
}

// ---------------------------------------------------------------------------
// Service factory
// ---------------------------------------------------------------------------

function makeService(review: VenueReview | null = null): VenueReviewService {
    const service: AnyService = new VenueReviewService({});
    service.model = makeReviewModel(review);
    service._venueModel = makeVenueModel();
    // VenueService.recomputeRating is called inside the review service;
    // stub it to prevent cascading model dependencies.
    service._venueService = {
        recomputeRating: vi.fn().mockResolvedValue({ data: null })
    };
    return service as VenueReviewService;
}

beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(permissionUtils, 'hasPermission').mockImplementation((actor, permission) =>
        (actor as Actor).permissions.includes(permission)
    );
    mockSchedule.mockReset();
    mockInitialState.mockReset();
    mockInitialState.mockResolvedValue(ModerationStatusEnum.APPROVED);
});

// ---------------------------------------------------------------------------
// moderateReview
// ---------------------------------------------------------------------------

describe('VenueReviewService.moderateReview', () => {
    it('should return FORBIDDEN when actor lacks VENUE_MODERATE_REVIEW', async () => {
        const service = makeService();
        const result = await service.moderateReview(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            reviewerActor
        );
        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
    });

    it('should return NOT_FOUND when review does not exist', async () => {
        const service = makeService(null);
        const result = await service.moderateReview(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            staffActor
        );
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('should approve a review and return the updated entity', async () => {
        const review = makeReview({ deletedAt: null });
        const service = makeService(review);
        const input: VenueReviewModerateInput = {
            id: REVIEW_ID,
            decision: ModerationStatusEnum.APPROVED
        };
        const result = await service.moderateReview(input, staffActor);
        expect(result.error).toBeUndefined();
        expect(result.data).toBeDefined();
    });

    it('should reject a review and return the updated entity', async () => {
        const review = makeReview({ deletedAt: null });
        const service = makeService(review);
        const input: VenueReviewModerateInput = {
            id: REVIEW_ID,
            decision: ModerationStatusEnum.REJECTED,
            reason: 'Inappropriate content'
        };
        const result = await service.moderateReview(input, staffActor);
        expect(result.error).toBeUndefined();
        expect((service as AnyService).model.applyModeration).toHaveBeenCalledWith(
            expect.objectContaining({
                id: REVIEW_ID,
                decision: ModerationStatusEnum.REJECTED,
                reason: 'Inappropriate content'
            }),
            undefined
        );
    });

    it('should trigger rating recompute after moderation decision', async () => {
        const review = makeReview({ deletedAt: null });
        const service = makeService(review);
        const recomputeSpy = (service as AnyService)._venueService.recomputeRating;

        await service.moderateReview(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            staffActor
        );

        expect(recomputeSpy).toHaveBeenCalledWith(VENUE_ID, expect.any(Array), undefined);
    });
});

// ---------------------------------------------------------------------------
// getPendingCount
// ---------------------------------------------------------------------------

describe('VenueReviewService.getPendingCount', () => {
    it('should return FORBIDDEN when actor lacks VENUE_MODERATE_REVIEW', async () => {
        const service = makeService();
        const result = await service.getPendingCount(reviewerActor);
        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
    });

    it('should return the pending review count for staff', async () => {
        const service = makeService();
        (service as AnyService).model.count.mockResolvedValue(7);
        const result = await service.getPendingCount(staffActor);
        expect(result.error).toBeUndefined();
        expect(result.data?.count).toBe(7);
    });

    it('should query only PENDING, non-deleted reviews', async () => {
        const service = makeService();
        const mockCount = (service as AnyService).model.count;

        await service.getPendingCount(staffActor);

        expect(mockCount).toHaveBeenCalledWith(
            expect.objectContaining({
                moderationState: ModerationStatusEnum.PENDING,
                deletedAt: null
            }),
            expect.any(Object)
        );
    });
});

// ---------------------------------------------------------------------------
// listByVenue
// ---------------------------------------------------------------------------

describe('VenueReviewService.listByVenue', () => {
    it('should return the list of APPROVED+ACTIVE reviews for a listing', async () => {
        const approvedReview = makeReview({
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            moderationState: ModerationStatusEnum.APPROVED,
            deletedAt: null
        });
        const service = makeService(approvedReview);
        const result = await service.listByVenue(VENUE_ID, staffActor);
        expect(result.error).toBeUndefined();
        expect(result.data?.reviews).toBeDefined();
        expect(result.data?.total).toBeGreaterThanOrEqual(0);
    });

    it('should query with APPROVED + ACTIVE + deletedAt: null filters via findAllWithRelations (Bug B7b fix)', async () => {
        const service = makeService();
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await service.listByVenue(VENUE_ID, staffActor);

        // After B7b fix: listByVenue uses findAllWithRelations (arg[0]=relations, arg[1]=where)
        expect(mockFindAllWithRelations).toHaveBeenCalledWith(
            expect.objectContaining({ user: true }),
            expect.objectContaining({
                venueId: VENUE_ID,
                lifecycleState: LifecycleStatusEnum.ACTIVE,
                moderationState: ModerationStatusEnum.APPROVED,
                deletedAt: null
            }),
            expect.any(Object),
            undefined,
            undefined
        );
    });

    it('returns empty without reading reviews for a PURGED listing', async () => {
        const service = makeService();
        const listingModel = (service as AnyService)._venueModel;
        listingModel.findById.mockResolvedValue({
            publicationStatus: PublicationStatusEnum.PURGED
        });

        const result = await service.listByVenue(VENUE_ID, staffActor);

        expect(result.data).toEqual({ reviews: [], total: 0 });
        expect((service as AnyService).model.findAllWithRelations).not.toHaveBeenCalled();
    });

    it.each([
        PublicationStatusEnum.PUBLISHED,
        PublicationStatusEnum.ARCHIVED
    ])('continues reading reviews for %s listings', async (publicationStatus) => {
        const review = makeReview({
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            moderationState: ModerationStatusEnum.APPROVED,
            deletedAt: null
        });
        const service = makeService(review);
        (service as AnyService)._venueModel.findById.mockResolvedValue({
            publicationStatus
        });

        const result = await service.listByVenue(VENUE_ID, staffActor);

        expect(result.error).toBeUndefined();
        expect(result.data?.reviews).toHaveLength(1);
        expect((service as AnyService).model.findAllWithRelations).toHaveBeenCalledOnce();
    });
});

// ---------------------------------------------------------------------------
// _beforeCreate: duplicate review prevention
// ---------------------------------------------------------------------------

describe('VenueReviewService._beforeCreate', () => {
    it('masks a DRAFT listing exactly like a missing listing', async () => {
        const service = makeService();
        const model = (service as AnyService)._venueModel;
        model.findById
            .mockResolvedValueOnce({
                id: VENUE_ID,
                ownerId: OTHER_USER,
                publicationStatus: PublicationStatusEnum.DRAFT
            })
            .mockResolvedValueOnce(null);
        const beforeCreate = (service as AnyService)._beforeCreate.bind(service);
        const input = { venueId: VENUE_ID, overallRating: 4 };
        const capture = async () => {
            try {
                await beforeCreate(input, reviewerActor, { hookState: {} });
            } catch (error) {
                if (error instanceof ServiceError)
                    return { code: error.code, message: error.message };
                throw error;
            }
            throw new Error('expected review refusal');
        };
        expect(await capture()).toEqual(await capture());
    });

    it('should throw ALREADY_EXISTS when user has an existing review', async () => {
        const existingReview = makeReview();
        const service = makeService();
        (service as AnyService).model.findOne.mockResolvedValue(existingReview);

        const beforeCreate = (service as AnyService)._beforeCreate.bind(service);
        await expect(
            beforeCreate({ venueId: VENUE_ID, overallRating: 4 }, reviewerActor, {
                hookState: {}
            })
        ).rejects.toMatchObject({ code: ServiceErrorCode.ALREADY_EXISTS });
    });

    it.each([
        ModerationStatusEnum.APPROVED,
        ModerationStatusEnum.PENDING
    ])('should persist the state the content filter resolved (%s) and ignore a caller-supplied one', async (resolved) => {
        const service = makeService();
        (service as AnyService).model.findOne.mockResolvedValue(null);
        mockInitialState.mockResolvedValue(resolved);

        const beforeCreate = (service as AnyService)._beforeCreate.bind(service);
        const patch = await beforeCreate(
            {
                venueId: VENUE_ID,
                overallRating: 4,
                title: 'Great',
                content: 'Loved it',
                moderationState: ModerationStatusEnum.REJECTED
            },
            reviewerActor,
            { hookState: {} }
        );

        expect(patch.moderationState).toBe(resolved);
        expect(patch.userId).toBe(REVIEWER_ID);
        expect(mockInitialState).toHaveBeenCalledWith({
            entityType: 'venue',
            title: 'Great',
            content: 'Loved it'
        });
    });
});

// ---------------------------------------------------------------------------
// Permission hooks
// ---------------------------------------------------------------------------

describe('VenueReviewService permission hooks', () => {
    it('_canCreate should throw FORBIDDEN for unauthenticated actor', () => {
        const service = makeService();
        expect(() => (service as AnyService)._canCreate(unauthActor, {})).toThrow();
    });

    it('_canCreate should allow authenticated actor', () => {
        const service = makeService();
        expect(() => (service as AnyService)._canCreate(reviewerActor, {})).not.toThrow();
    });

    it('_canUpdate should throw FORBIDDEN without VENUE_EDIT_ALL', () => {
        const service = makeService();
        expect(() => (service as AnyService)._canUpdate(reviewerActor, {})).toThrow();
    });

    it('_canUpdate should allow staff with VENUE_EDIT_ALL', () => {
        const service = makeService();
        expect(() => (service as AnyService)._canUpdate(staffActor, {})).not.toThrow();
    });

    it('_canSoftDelete should allow review author', () => {
        const review = makeReview();
        const service = makeService(review);
        expect(() => (service as AnyService)._canSoftDelete(reviewerActor, review)).not.toThrow();
    });

    it('_canSoftDelete should allow staff with VENUE_EDIT_ALL', () => {
        const review = makeReview();
        const service = makeService(review);
        expect(() => (service as AnyService)._canSoftDelete(staffActor, review)).not.toThrow();
    });

    it('_canSoftDelete should throw FORBIDDEN for non-author without VENUE_EDIT_ALL', () => {
        const review = makeReview();
        const service = makeService(review);
        const stranger: Actor = { id: OTHER_USER, roles: [RoleEnum.USER], permissions: [] };
        expect(() => (service as AnyService)._canSoftDelete(stranger, review)).toThrow();
    });

    it('_canHardDelete should throw FORBIDDEN without VENUE_EDIT_ALL', () => {
        const service = makeService();
        expect(() => (service as AnyService)._canHardDelete(reviewerActor, {})).toThrow();
    });

    it('_canRestore should throw FORBIDDEN without VENUE_EDIT_ALL', () => {
        const service = makeService();
        expect(() => (service as AnyService)._canRestore(reviewerActor, {})).toThrow();
    });
});

// ---------------------------------------------------------------------------
// ENTITY_NAME
// ---------------------------------------------------------------------------

describe('VenueReviewService.ENTITY_NAME', () => {
    it('should be "venueReview"', () => {
        expect(VenueReviewService.ENTITY_NAME).toBe('venueReview');
    });
});

// ---------------------------------------------------------------------------
// Bug B7b regression — listByVenue loads user relation
// Fixes: review authors always showing "Usuario" (findAll never joined the
// users table; findAllWithRelations with { user: true } does).
// ---------------------------------------------------------------------------

describe('VenueReviewService.listByVenue — B7b regression (user relation loaded)', () => {
    it('requests user: true in the relations argument of findAllWithRelations', async () => {
        const review = makeReview({
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            moderationState: ModerationStatusEnum.APPROVED,
            deletedAt: null
        });
        const service = makeService(review);
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await service.listByVenue(VENUE_ID, staffActor);

        // arg[0] must include user: true so the DB layer performs the JOIN
        expect(mockFindAllWithRelations.mock.calls[0]?.[0]).toMatchObject({ user: true });
    });

    it('preserves the APPROVED + ACTIVE + deletedAt: null security invariant after loading relations', async () => {
        const service = makeService();
        const mockFindAllWithRelations = (service as AnyService).model.findAllWithRelations;

        await service.listByVenue(VENUE_ID, staffActor);

        // arg[1] is the where object — security filters must remain
        expect(mockFindAllWithRelations.mock.calls[0]?.[1]).toMatchObject({
            venueId: VENUE_ID,
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            moderationState: ModerationStatusEnum.APPROVED,
            deletedAt: null
        });
    });

    it('returns a result object with reviews and total', async () => {
        const review = makeReview({
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            moderationState: ModerationStatusEnum.APPROVED,
            deletedAt: null
        });
        const service = makeService(review);

        const result = await service.listByVenue(VENUE_ID, staffActor);

        expect(result.error).toBeUndefined();
        expect(result.data?.reviews).toBeDefined();
        expect(result.data?.total).toBeGreaterThanOrEqual(0);
    });
});

describe('VenueReviewService.search pagination (HOS-1900)', () => {
    it('forwards page and pageSize from ctx.pagination to the model', async () => {
        // Arrange
        const service = makeService(null);

        // Act
        await service.search(reviewerActor, { page: 2, pageSize: 5 });

        // Assert
        const model = (service as AnyService).model;
        expect(model.findAll.mock.calls[0]?.[1]).toEqual({ page: 2, pageSize: 5 });
    });
});

describe('VenueReviewService rating recompute dimension votes', () => {
    it('passes only explicitly voted dimensions and retains overallRating', async () => {
        const service = makeService(null);
        const model = (service as AnyService).model;
        model.findAll.mockResolvedValue({
            items: [makeReview({ rating: { service: 3 }, overallRating: 4 })],
            total: 1
        });
        const recompute = (service as AnyService)._venueService.recomputeRating;

        await (service as AnyService)._recomputeListingRating(VENUE_ID, {});

        expect(recompute).toHaveBeenCalledWith(
            VENUE_ID,
            [{ service: 3, overallRating: 4 }],
            undefined
        );
    });
});

// ---------------------------------------------------------------------------
// HOS-2089: delete / hard delete / restore must recompute the listing rating
// ---------------------------------------------------------------------------

describe('VenueReviewService delete/restore rating recompute (HOS-2089)', () => {
    const remaining = () =>
        makeReview({
            id: '00000000-0000-4000-a000-0000000000ff',
            moderationState: ModerationStatusEnum.APPROVED,
            rating: { service: 3 },
            overallRating: 4
        });

    const cases = [
        { op: 'softDelete', deletedAt: null },
        { op: 'hardDelete', deletedAt: null },
        { op: 'restore', deletedAt: new Date('2024-02-01') }
    ] as const;

    it.each(
        cases
    )('$op recomputes the venue rating from the remaining APPROVED non-deleted reviews', async ({
        op,
        deletedAt
    }) => {
        // Arrange
        const service = makeService(
            makeReview({ moderationState: ModerationStatusEnum.APPROVED, deletedAt })
        );
        const model = (service as AnyService).model;
        model.hardDelete.mockResolvedValue(1);
        model.restore.mockResolvedValue(1);
        model.softDelete.mockResolvedValue(1);
        model.findAll.mockResolvedValue({ items: [remaining()], total: 1 });
        const recompute = (service as AnyService)._venueService.recomputeRating;

        // Act
        const result = await (service as AnyService)[op](staffActor, REVIEW_ID);

        // Assert
        expect(result.error).toBeUndefined();
        expect(model.findAll).toHaveBeenCalledTimes(1);
        expect(model.findAll.mock.calls[0]?.[0]).toEqual({
            venueId: VENUE_ID,
            moderationState: ModerationStatusEnum.APPROVED,
            deletedAt: null
        });
        expect(recompute).toHaveBeenCalledTimes(1);
        expect(recompute).toHaveBeenCalledWith(
            VENUE_ID,
            [{ service: 3, overallRating: 4 }],
            undefined
        );
    });

    it('softDelete of the only approved review recomputes against an empty set', async () => {
        const service = makeService(
            makeReview({ moderationState: ModerationStatusEnum.APPROVED, deletedAt: null })
        );
        const model = (service as AnyService).model;
        model.softDelete.mockResolvedValue(1);
        model.findAll.mockResolvedValue({ items: [], total: 0 });
        const recompute = (service as AnyService)._venueService.recomputeRating;

        await service.softDelete(staffActor, REVIEW_ID);

        expect(recompute).toHaveBeenCalledWith(VENUE_ID, [], undefined);
    });
});

// ---------------------------------------------------------------------------
// HOS-3116: the public page is purged when a review write changes what it shows
// ---------------------------------------------------------------------------

describe('VenueReviewService public page revalidation (HOS-3116)', () => {
    const listing = (overrides: Record<string, unknown> = {}) => ({
        id: VENUE_ID,
        slug: 'the-listing',
        destinationId: null,
        publicationStatus: PublicationStatusEnum.PUBLISHED,
        ...overrides
    });
    const arrange = (found: unknown) => {
        const service = makeService(makeReview({ deletedAt: null }));
        (service as AnyService)._venueService.recomputeRating.mockResolvedValue({ data: found });
        return service;
    };

    it('purges the listing page after a review is created', async () => {
        const service = arrange(listing());

        await (service as AnyService)._afterCreate(makeReview(), reviewerActor, {});

        expect(mockSchedule).toHaveBeenCalledTimes(1);
        expect(mockSchedule).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'venue', id: VENUE_ID, slug: 'the-listing' })
        );
    });

    it.each([
        ModerationStatusEnum.APPROVED,
        ModerationStatusEnum.REJECTED
    ] as const)('purges the listing page after an admin decision (%s)', async (decision) => {
        const service = arrange(listing());

        await service.moderateReview({ id: REVIEW_ID, decision }, staffActor);

        expect(mockSchedule).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'venue', slug: 'the-listing' })
        );
    });

    it('purges nothing for a listing that is not public', async () => {
        const service = arrange(listing({ publicationStatus: PublicationStatusEnum.DRAFT }));

        await (service as AnyService)._afterCreate(makeReview(), reviewerActor, {});

        expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('never fails the review write when scheduling the purge throws', async () => {
        const service = arrange(listing());
        mockSchedule.mockImplementation(() => {
            throw new Error('cloudflare down');
        });

        await expect(
            (service as AnyService)._afterCreate(makeReview(), reviewerActor, {})
        ).resolves.toBeDefined();
    });
});
