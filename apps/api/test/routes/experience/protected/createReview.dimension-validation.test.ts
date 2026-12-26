/**
 * HOS-3255 — experience review over the real protected HTTP route
 * (`POST /api/v1/protected/experiences/:experienceId/reviews`).
 *
 * Regression for the 500: the web sent only `overallRating` and `content`, the
 * schema let it through and `experience_reviews.rating` is NOT NULL. A review
 * without the full breakdown is now a 400 and writes nothing.
 */
import { PermissionEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const EXPERIENCE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const REVIEW_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const BASE = '/api/v1/protected/experiences';

const fixtures = vi.hoisted(() => ({
    experience: null as Record<string, unknown> | null,
    rejectionReason: null as string | null,
    created: [] as Record<string, unknown>[]
}));

/**
 * The content filter reads its thresholds from the DB (HOS-3116: a new review is now
 * resolved by it). No DB here: no row means the code constants.
 */
// The write_reviews entitlement gate (HOS-3116) is covered in commercial-gates.listing-reviews.test.ts.
vi.mock('../../../../src/utils/listing-access/user-gate', async (importOriginal) => {
    const actual =
        await importOriginal<typeof import('../../../../src/utils/listing-access/user-gate')>();
    return { ...actual, enforceUserGate: vi.fn().mockResolvedValue(undefined) };
});

vi.mock('@repo/db', async (importOriginal) => {
    const orig = await importOriginal<typeof import('@repo/db')>();
    return {
        ...orig,
        ContentModerationThresholdModel: class {
            async findByContext() {
                return null;
            }
        }
    };
});

vi.mock('@repo/service-core', async (importOriginal) => {
    const orig = await importOriginal<typeof import('@repo/service-core')>();

    const reviewModel = {
        findOne: async () => null,
        findAll: async () => ({ items: [], total: 0 }),
        findOneWithRelations: async () => null,
        create: async (data: Record<string, unknown>) => {
            fixtures.created.push(data);
            return {
                ...data,
                id: REVIEW_ID,
                lifecycleState: 'ACTIVE',
                createdAt: new Date(),
                updatedAt: new Date()
            };
        }
    };
    const experienceModel = { findById: async () => fixtures.experience };
    const experienceService = { recomputeRating: async () => undefined };

    class ExperienceReviewService extends orig.ExperienceReviewService {
        constructor(config: ConstructorParameters<typeof orig.ExperienceReviewService>[0]) {
            super(config);
            const self = this as unknown as {
                model: unknown;
                _experienceModel: unknown;
                _experienceService: unknown;
            };
            self.model = reviewModel;
            self._experienceModel = experienceModel;
            self._experienceService = experienceService;
        }

        async create(...args: Parameters<typeof orig.ExperienceReviewService.prototype.create>) {
            if (fixtures.rejectionReason) {
                return {
                    error: {
                        code: 'VALIDATION_ERROR' as never,
                        message: 'Validation rejected',
                        reason: fixtures.rejectionReason,
                        details: { field: 'internal.secret', reason: fixtures.rejectionReason }
                    }
                } as unknown as Awaited<
                    ReturnType<typeof orig.ExperienceReviewService.prototype.create>
                >;
            }
            return super.create(...args);
        }
    }

    return { ...orig, ExperienceReviewService, assertListingWritable: async () => undefined };
});

const actorHeaders = {
    'content-type': 'application/json',
    'user-agent': 'vitest',
    'x-mock-actor-role': 'USER',
    'x-mock-actor-id': ACTOR_ID,
    'x-mock-actor-permissions': JSON.stringify([PermissionEnum.EXPERIENCE_REVIEW_CREATE])
};

const FULL = { guide: 5, organization: 4, safety: 4, value: 4 };

describe('HOS-3255 — experience review dimensions over HTTP', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
        fixtures.experience = {
            id: EXPERIENCE_ID,
            ownerId: OWNER_ID,
            publicationStatus: 'PUBLISHED',
            businessLines: ['standard']
        };
    });

    beforeEach(() => {
        fixtures.rejectionReason = null;
        fixtures.created.length = 0;
    });

    const post = (body: Record<string, unknown>) =>
        app.request(`${BASE}/${EXPERIENCE_ID}/reviews`, {
            method: 'POST',
            headers: actorHeaders,
            body: JSON.stringify(body)
        });

    it('answers 400, not 500, to a body without rating and writes nothing', async () => {
        const res = await post({ overallRating: 5, content: 'Una salida muy linda.' });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.code).toBe('VALIDATION_ERROR');
        expect(fixtures.created).toEqual([]);
    });

    it('answers 201 to a full breakdown and stores the computed average twice', async () => {
        const res = await post({ rating: FULL, overallRating: 1, averageRating: 1 });

        expect(res.status).toBe(201);
        expect(fixtures.created[0]).toMatchObject({
            rating: FULL,
            averageRating: 4.25,
            overallRating: 4.25,
            moderationState: 'APPROVED'
        });
    });

    it('answers DIMENSION_REQUIRED naming the missing dimension', async () => {
        const res = await post({ rating: { guide: 5, organization: 4, value: 4 } });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.reason).toBe('DIMENSION_REQUIRED');
        expect(body.error.details).toMatchObject({ field: 'rating.safety' });
    });

    it.each([
        ['an unknown key', { ...FULL, food: 4 }],
        ['a value below 1', { ...FULL, safety: 0 }],
        ['a value above 5', { ...FULL, safety: 6 }],
        ['a decimal value', { ...FULL, safety: 4.5 }]
    ])('answers 400 to %s', async (_label, rating) => {
        const res = await post({ rating });

        expect(res.status).toBe(400);
        expect(fixtures.created).toEqual([]);
    });

    it('hides details for other VALIDATION_ERROR reasons', async () => {
        fixtures.rejectionReason = 'INTERNAL_VALIDATION';
        const res = await post({ rating: FULL });

        expect(res.status).toBe(400);
        const body = await res.json();
        expect(body.error.details).toBeUndefined();
    });
});
