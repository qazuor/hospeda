/**
 * experience.review.service.test.ts
 *
 * Unit tests for ExperienceReviewService (SPEC-240 T-017).
 *
 * Coverage:
 * - moderateReview: permission gate, NOT_FOUND, approve/reject path,
 *   rating recompute triggered.
 * - getPendingCount: permission gate, count delegation.
 * - listByExperience: returns APPROVED+ACTIVE reviews only.
 * - _beforeCreate: duplicate review prevention (ALREADY_EXISTS), moderationState forced PENDING.
 * - _canCreate: requires authentication.
 * - _canUpdate / _canHardDelete / _canRestore: staff-only gates.
 * - _canSoftDelete: author OR staff may delete.
 *
 * DB interactions are fully mocked — no real DB is touched.
 */

import type { ExperienceReview } from '@repo/schemas';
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
    type ExperienceReviewModerateInput,
    ExperienceReviewService
} from '../../../src/services/experience/experience.review.service';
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

// biome-ignore lint/suspicious/noExplicitAny: test helper — explicit any is intentional for mock wiring
type AnyService = any;

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const REVIEW_ID = '00000000-0000-4000-a000-000000000001';
const EXPERIENCE_ID = '00000000-0000-4000-a000-000000000002';
const REVIEWER_ID = '00000000-0000-4000-a000-000000000003';
const STAFF_ID = '00000000-0000-4000-a000-000000000004';
const OTHER_USER = '00000000-0000-4000-a000-000000000005';

function makeReview(overrides: Partial<Record<string, unknown>> = {}): ExperienceReview {
    return {
        id: REVIEW_ID,
        experienceId: EXPERIENCE_ID,
        userId: REVIEWER_ID,
        overallRating: 4,
        averageRating: 0,
        lifecycleState: LifecycleStatusEnum.ACTIVE,
        moderationState: ModerationStatusEnum.PENDING,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
        ...overrides
    } as ExperienceReview;
}

const staffActor: Actor = {
    id: STAFF_ID,
    roles: [RoleEnum.ADMIN],
    permissions: [
        PermissionEnum.EXPERIENCE_EDIT_ALL,
        PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
        PermissionEnum.EXPERIENCE_VIEW_ALL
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

const otherActor: Actor = {
    id: OTHER_USER,
    roles: [RoleEnum.USER],
    permissions: []
};

// ---------------------------------------------------------------------------
// Mock model factory for review model
// ---------------------------------------------------------------------------

function makeReviewModel(review: ExperienceReview | null = null) {
    return {
        entityName: 'experience_reviews',
        findById: vi.fn().mockResolvedValue(review),
        findOne: vi.fn().mockResolvedValue(null), // default: no duplicate
        findAll: vi
            .fn()
            .mockResolvedValue({ items: review ? [review] : [], total: review ? 1 : 0 }),
        create: vi.fn().mockImplementation(async (data: Partial<ExperienceReview>) => ({
            id: REVIEW_ID,
            ...data
        })),
        update: vi
            .fn()
            .mockImplementation(async (_where: unknown, data: Partial<ExperienceReview>) => ({
                id: REVIEW_ID,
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
        findWithRelations: vi.fn().mockResolvedValue(review),
        count: vi.fn().mockResolvedValue(0),
        getTable: vi.fn(),
        raw: vi.fn()
    };
}

function makeExperienceModelMock() {
    return {
        entityName: 'experiences',
        findById: vi.fn().mockResolvedValue({
            id: EXPERIENCE_ID,
            ownerId: OTHER_USER,
            publicationStatus: PublicationStatusEnum.PUBLISHED
        }),
        update: vi.fn().mockResolvedValue({ id: EXPERIENCE_ID })
    };
}

function makeService(review: ExperienceReview | null = null): ExperienceReviewService {
    const service: AnyService = new ExperienceReviewService({});
    service.model = makeReviewModel(review);
    service._experienceModel = makeExperienceModelMock();
    // Stub out _experienceService.recomputeRating to avoid DB calls
    service._experienceService = {
        recomputeRating: vi.fn().mockResolvedValue({ data: null })
    };
    return service as ExperienceReviewService;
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

describe('ExperienceReviewService.moderateReview', () => {
    it('should return FORBIDDEN when actor lacks EXPERIENCE_MODERATE_REVIEW', async () => {
        const service = makeService(makeReview());
        const input: ExperienceReviewModerateInput = {
            id: REVIEW_ID,
            decision: ModerationStatusEnum.APPROVED
        };
        const result = await service.moderateReview(input, reviewerActor);
        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
    });

    it('should return NOT_FOUND when review does not exist', async () => {
        const service = makeService(null);
        const input: ExperienceReviewModerateInput = {
            id: REVIEW_ID,
            decision: ModerationStatusEnum.APPROVED
        };
        const result = await service.moderateReview(input, staffActor);
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('should approve a review and return the updated entity', async () => {
        const review = makeReview();
        const service = makeService(review);
        const input: ExperienceReviewModerateInput = {
            id: REVIEW_ID,
            decision: ModerationStatusEnum.APPROVED
        };
        const result = await service.moderateReview(input, staffActor);
        expect(result.error).toBeUndefined();
        expect(result.data).toBeDefined();
    });

    it('should reject a review with an optional reason', async () => {
        const review = makeReview();
        const service = makeService(review);
        const input: ExperienceReviewModerateInput = {
            id: REVIEW_ID,
            decision: ModerationStatusEnum.REJECTED,
            reason: 'Inappropriate content'
        };
        const result = await service.moderateReview(input, staffActor);
        expect(result.error).toBeUndefined();
        const applyArgs = (service as AnyService).model.applyModeration.mock.calls[0];
        expect(applyArgs?.[0]).toMatchObject({
            decision: ModerationStatusEnum.REJECTED,
            reason: 'Inappropriate content'
        });
    });

    it('should call recomputeRating after moderation', async () => {
        const review = makeReview();
        const service = makeService(review);
        const recomputeSpy = vi.spyOn(
            (service as AnyService)._experienceService,
            'recomputeRating'
        );
        await service.moderateReview(
            { id: REVIEW_ID, decision: ModerationStatusEnum.APPROVED },
            staffActor
        );
        expect(recomputeSpy).toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// getPendingCount
// ---------------------------------------------------------------------------

describe('ExperienceReviewService.getPendingCount', () => {
    it('should return FORBIDDEN when actor lacks EXPERIENCE_MODERATE_REVIEW', async () => {
        const service = makeService();
        const result = await service.getPendingCount(reviewerActor);
        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
    });

    it('should return the pending count for staff actors', async () => {
        const service = makeService();
        (service as AnyService).model.count.mockResolvedValueOnce(7);
        const result = await service.getPendingCount(staffActor);
        expect(result.error).toBeUndefined();
        expect(result.data?.count).toBe(7);
    });
});

// ---------------------------------------------------------------------------
// listByExperience
// ---------------------------------------------------------------------------

describe('ExperienceReviewService.listByExperience', () => {
    it('should return APPROVED+ACTIVE reviews for a listing', async () => {
        const review = makeReview({ moderationState: ModerationStatusEnum.APPROVED });
        const service = makeService(review);
        const result = await service.listByExperience(EXPERIENCE_ID, reviewerActor);
        expect(result.error).toBeUndefined();
        expect(result.data?.reviews).toBeDefined();
    });

    it('should query with lifecycleState=ACTIVE and moderationState=APPROVED', async () => {
        const service = makeService();
        await service.listByExperience(EXPERIENCE_ID, reviewerActor);
        const findAllArgs = (service as AnyService).model.findAll.mock.calls[0];
        expect(findAllArgs?.[0]).toMatchObject({
            experienceId: EXPERIENCE_ID,
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            moderationState: ModerationStatusEnum.APPROVED
        });
    });

    it('returns empty without reading reviews for a PURGED listing', async () => {
        const service = makeService();
        const listingModel = (service as AnyService)._experienceModel;
        listingModel.findById.mockResolvedValue({
            publicationStatus: PublicationStatusEnum.PURGED
        });

        const result = await service.listByExperience(EXPERIENCE_ID, reviewerActor);

        expect(result.data).toEqual({ reviews: [], total: 0 });
        expect((service as AnyService).model.findAll).not.toHaveBeenCalled();
    });

    it.each([
        PublicationStatusEnum.PUBLISHED,
        PublicationStatusEnum.ARCHIVED
    ])('continues reading reviews for %s listings', async (publicationStatus) => {
        const review = makeReview({
            moderationState: ModerationStatusEnum.APPROVED,
            deletedAt: null
        });
        const service = makeService(review);
        (service as AnyService)._experienceModel.findById.mockResolvedValue({
            publicationStatus
        });

        const result = await service.listByExperience(EXPERIENCE_ID, reviewerActor);

        expect(result.error).toBeUndefined();
        expect(result.data?.reviews).toHaveLength(1);
        expect((service as AnyService).model.findAll).toHaveBeenCalledOnce();
    });
});

// ---------------------------------------------------------------------------
// _beforeCreate — duplicate enforcement + moderationState PENDING
// ---------------------------------------------------------------------------

describe('ExperienceReviewService._beforeCreate', () => {
    it('masks a DRAFT listing exactly like a missing listing', async () => {
        const service = makeService();
        const model = (service as AnyService)._experienceModel;
        model.findById
            .mockResolvedValueOnce({
                id: EXPERIENCE_ID,
                ownerId: OTHER_USER,
                publicationStatus: PublicationStatusEnum.DRAFT
            })
            .mockResolvedValueOnce(null);
        const beforeCreate = (service as AnyService)._beforeCreate.bind(service);
        const input = { experienceId: EXPERIENCE_ID, overallRating: 4 };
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

    it('should throw ALREADY_EXISTS when user already reviewed this listing', async () => {
        const existingReview = makeReview();
        const service = makeService(existingReview);
        // findOne returning a row means "user already has a review"
        (service as AnyService).model.findOne.mockResolvedValueOnce(existingReview);

        await expect(
            (service as AnyService)._beforeCreate(
                { experienceId: EXPERIENCE_ID, overallRating: 5 },
                reviewerActor,
                {}
            )
        ).rejects.toMatchObject({ code: ServiceErrorCode.ALREADY_EXISTS });
    });

    it.each([
        ModerationStatusEnum.APPROVED,
        ModerationStatusEnum.PENDING
    ])('should persist the state the content filter resolved (%s) and ignore a caller-supplied one', async (resolved) => {
        const service = makeService();
        mockInitialState.mockResolvedValue(resolved);
        const patch = await (service as AnyService)._beforeCreate(
            {
                experienceId: EXPERIENCE_ID,
                overallRating: 4,
                title: 'Great',
                content: 'Loved it',
                moderationState: ModerationStatusEnum.REJECTED
            },
            reviewerActor,
            {}
        );
        expect(patch.moderationState).toBe(resolved);
        expect(mockInitialState).toHaveBeenCalledWith({
            entityType: 'experience',
            title: 'Great',
            content: 'Loved it'
        });
    });

    it('should set userId to the actor id', async () => {
        const service = makeService();
        const patch = await (service as AnyService)._beforeCreate(
            { experienceId: EXPERIENCE_ID, overallRating: 4 },
            reviewerActor,
            {}
        );
        expect(patch.userId).toBe(REVIEWER_ID);
    });

    it('persists averageRating as the mean of the voted dimensions (HOS-2083)', async () => {
        const service = makeService();
        const patch = await (service as AnyService)._beforeCreate(
            {
                experienceId: EXPERIENCE_ID,
                overallRating: 1,
                rating: { food: 5, service: 4, ambiance: 5, value: 4 }
            },
            reviewerActor,
            {}
        );
        expect(patch).toHaveProperty('averageRating', 4.5);
    });

    it('falls back to overallRating as averageRating when there is no breakdown (HOS-2083)', async () => {
        const service = makeService();
        const patch = await (service as AnyService)._beforeCreate(
            { experienceId: EXPERIENCE_ID, overallRating: 4 },
            reviewerActor,
            {}
        );
        expect(patch).toHaveProperty('averageRating', 4);
    });

    it('hands averageRating 4.5 to the model on create, never the 0 default (HOS-2083)', async () => {
        const service = makeService();
        const model = (service as AnyService).model;
        await service.create(reviewerActor, {
            experienceId: EXPERIENCE_ID,
            overallRating: 1,
            rating: { food: 5, service: 4, ambiance: 5, value: 4 }
        });
        expect(model.create).toHaveBeenCalledTimes(1);
        const payload = model.create.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(payload).toHaveProperty('averageRating', 4.5);
    });
});

// ---------------------------------------------------------------------------
// _canCreate
// ---------------------------------------------------------------------------

describe('ExperienceReviewService._canCreate', () => {
    it('should throw FORBIDDEN when actor has no id (unauthenticated)', () => {
        const service = makeService();
        expect(() =>
            (service as AnyService)._canCreate(unauthActor, {
                experienceId: EXPERIENCE_ID,
                overallRating: 3
            })
        ).toThrow();
    });

    it('should not throw for an authenticated actor', () => {
        const service = makeService();
        expect(() =>
            (service as AnyService)._canCreate(reviewerActor, {
                experienceId: EXPERIENCE_ID,
                overallRating: 4
            })
        ).not.toThrow();
    });
});

// ---------------------------------------------------------------------------
// _canUpdate / _canHardDelete / _canRestore — staff-only gates
// ---------------------------------------------------------------------------

describe('ExperienceReviewService permission gates (staff-only)', () => {
    it('_canUpdate: should throw FORBIDDEN for non-staff actor', () => {
        const review = makeReview();
        const service = makeService(review);
        expect(() => (service as AnyService)._canUpdate(reviewerActor, review)).toThrow();
    });

    it('_canUpdate: should not throw for staff actor', () => {
        const review = makeReview();
        const service = makeService(review);
        expect(() => (service as AnyService)._canUpdate(staffActor, review)).not.toThrow();
    });

    it('_canHardDelete: should throw FORBIDDEN for non-staff actor', () => {
        const review = makeReview();
        const service = makeService(review);
        expect(() => (service as AnyService)._canHardDelete(reviewerActor, review)).toThrow();
    });

    it('_canRestore: should throw FORBIDDEN for non-staff actor', () => {
        const review = makeReview();
        const service = makeService(review);
        expect(() => (service as AnyService)._canRestore(reviewerActor, review)).toThrow();
    });
});

// ---------------------------------------------------------------------------
// _canSoftDelete — author OR staff may delete
// ---------------------------------------------------------------------------

describe('ExperienceReviewService._canSoftDelete', () => {
    it('should allow the review author to soft-delete their own review', () => {
        const review = makeReview();
        const service = makeService(review);
        expect(() => (service as AnyService)._canSoftDelete(reviewerActor, review)).not.toThrow();
    });

    it('should allow staff to soft-delete any review', () => {
        const review = makeReview();
        const service = makeService(review);
        expect(() => (service as AnyService)._canSoftDelete(staffActor, review)).not.toThrow();
    });

    it('should throw FORBIDDEN for a non-author non-staff actor', () => {
        const review = makeReview();
        const service = makeService(review);
        expect(() => (service as AnyService)._canSoftDelete(otherActor, review)).toThrow();
    });
});

// ---------------------------------------------------------------------------
// _executeSearch / _executeCount force-override to APPROVED+ACTIVE
// ---------------------------------------------------------------------------

describe('ExperienceReviewService._executeSearch force-filter', () => {
    it('should always query with lifecycleState=ACTIVE and moderationState=APPROVED', async () => {
        const service = makeService();
        await (service as AnyService)._executeSearch({ page: 1, pageSize: 10 }, reviewerActor, {});
        const findAllArgs = (service as AnyService).model.findAll.mock.calls[0];
        expect(findAllArgs?.[0]).toMatchObject({
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            moderationState: ModerationStatusEnum.APPROVED
        });
    });

    it('_executeCount should also force-filter to APPROVED+ACTIVE', async () => {
        const service = makeService();
        await (service as AnyService)._executeCount({ page: 1, pageSize: 10 }, reviewerActor, {});
        const countArgs = (service as AnyService).model.count.mock.calls[0];
        expect(countArgs?.[0]).toMatchObject({
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            moderationState: ModerationStatusEnum.APPROVED
        });
    });
});

// ---------------------------------------------------------------------------
// B-1 regression: _recomputeListingRating must use IDENTITY dimension mapping
// ---------------------------------------------------------------------------

describe('ExperienceReviewService._recomputeListingRating — rating math (B-1 regression)', () => {
    it('should pass food/service/ambiance/value identity mapping to recomputeRating', async () => {
        // Two all-5 reviews. With CORRECT mapping: averageRating = (5+5+5+5)/4 = 5.0.
        // With the old broken mapping (guide/overall → undefined→0): (5+0+0+5)/4 = 2.5.
        const allFiveReview = makeReview({
            moderationState: ModerationStatusEnum.APPROVED,
            rating: { food: 5, service: 5, ambiance: 5, value: 5 }
        });

        const service = makeService();
        // Override findAll to return two all-5 approved reviews.
        (service as AnyService).model.findAll.mockResolvedValue({
            items: [
                allFiveReview,
                { ...allFiveReview, id: '00000000-0000-4000-a000-00000000000f' }
            ],
            total: 2
        });

        const recomputeSpy = vi.spyOn(
            (service as AnyService)._experienceService,
            'recomputeRating'
        );

        await (service as AnyService)._recomputeListingRating(EXPERIENCE_ID, {});

        expect(recomputeSpy).toHaveBeenCalledTimes(1);
        const passedRows = recomputeSpy.mock.calls[0]?.[1] as Array<Record<string, number | null>>;
        // Each row must have the IDENTITY mapping: food→food, service→service, etc.
        for (const row of passedRows) {
            expect(row.food).toBe(5);
            expect(row.service).toBe(5);
            expect(row.ambiance).toBe(5);
            expect(row.value).toBe(5);
        }
    });
});

describe('ExperienceReviewService.search pagination (HOS-1900)', () => {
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

// ---------------------------------------------------------------------------
// HOS-2089: delete / hard delete / restore must recompute the listing rating
// ---------------------------------------------------------------------------

describe('ExperienceReviewService delete/restore rating recompute (HOS-2089)', () => {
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
    )('$op recomputes the experience rating from the remaining APPROVED non-deleted reviews', async ({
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
        const recompute = (service as AnyService)._experienceService.recomputeRating;

        // Act
        const result = await (service as AnyService)[op](staffActor, REVIEW_ID);

        // Assert
        expect(result.error).toBeUndefined();
        expect(model.findAll).toHaveBeenCalledTimes(1);
        expect(model.findAll.mock.calls[0]?.[0]).toEqual({
            experienceId: EXPERIENCE_ID,
            moderationState: ModerationStatusEnum.APPROVED,
            deletedAt: null
        });
        expect(recompute).toHaveBeenCalledTimes(1);
        expect(recompute).toHaveBeenCalledWith(
            EXPERIENCE_ID,
            [
                {
                    food: null,
                    service: 3,
                    ambiance: null,
                    value: null,
                    overallRating: 4
                }
            ],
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
        const recompute = (service as AnyService)._experienceService.recomputeRating;

        await service.softDelete(staffActor, REVIEW_ID);

        expect(recompute).toHaveBeenCalledWith(EXPERIENCE_ID, [], undefined);
    });
});

// ---------------------------------------------------------------------------
// HOS-3116: the public page is purged when a review write changes what it shows
// ---------------------------------------------------------------------------

describe('ExperienceReviewService public page revalidation (HOS-3116)', () => {
    const listing = (overrides: Record<string, unknown> = {}) => ({
        id: EXPERIENCE_ID,
        slug: 'the-listing',
        destinationId: null,
        publicationStatus: PublicationStatusEnum.PUBLISHED,
        ...overrides
    });
    const arrange = (found: unknown) => {
        const service = makeService(makeReview({ deletedAt: null }));
        (service as AnyService)._experienceService.recomputeRating.mockResolvedValue({
            data: found
        });
        return service;
    };

    it('purges the listing page after a review is created', async () => {
        const service = arrange(listing());

        await (service as AnyService)._afterCreate(makeReview(), reviewerActor, {});

        expect(mockSchedule).toHaveBeenCalledTimes(1);
        expect(mockSchedule).toHaveBeenCalledWith(
            expect.objectContaining({
                entityType: 'experience',
                id: EXPERIENCE_ID,
                slug: 'the-listing'
            })
        );
    });

    it.each([
        ModerationStatusEnum.APPROVED,
        ModerationStatusEnum.REJECTED
    ] as const)('purges the listing page after an admin decision (%s)', async (decision) => {
        const service = arrange(listing());

        await service.moderateReview({ id: REVIEW_ID, decision }, staffActor);

        expect(mockSchedule).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'experience', slug: 'the-listing' })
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
