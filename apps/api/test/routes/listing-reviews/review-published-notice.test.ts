/**
 * The create and admin-moderate routes of the three verticals hand the owner notice
 * the review that may just have become public (HOS-3050, HOS-3116). Whether the owner
 * is actually told is decided by the conditional claim behind
 * `notifyListingReviewPublished`; here we pin that every route reaches it with the
 * right vertical and review id, and only after the write succeeded.
 *
 * Pattern: mock the route factories to capture the raw handlers and invoke them.
 *
 * @module test/routes/listing-reviews/review-published-notice
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (ctx: unknown, params: unknown, body: unknown) => Promise<unknown>;

const { handlers, mockModerate, mockCreate, mockAccModerate, mockNotify } = vi.hoisted(() => ({
    handlers: new Map<string, Handler>(),
    mockModerate: vi.fn(),
    mockCreate: vi.fn(),
    mockAccModerate: vi.fn(),
    mockNotify: vi.fn()
}));

vi.mock('../../../src/utils/route-factory', () => {
    const capture = (config: {
        method?: string;
        path: string;
        tags: string[];
        handler: Handler;
    }) => {
        handlers.set(`${config.tags.join('|')}${config.path}`, config.handler);
        return config.handler;
    };
    return {
        createAdminRoute: vi.fn(capture),
        createProtectedRoute: vi.fn(capture)
    };
});
vi.mock('../../../src/middlewares/rate-limit', () => ({
    createSlidingWindowPerUserRateLimit: () => async () => undefined
}));
vi.mock('../../../src/utils/listing-access/user-gate', () => ({
    enforceUserGate: vi.fn().mockResolvedValue(undefined)
}));
vi.mock('../../../src/utils/actor', () => ({ getActorFromContext: () => ({ id: 'actor' }) }));
vi.mock('../../../src/lib/listing-review-notifications', () => ({
    notifyListingReviewPublished: mockNotify
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));
vi.mock('@repo/service-core', () => {
    const listingService = function () {
        return {
            moderateReviewWithOutcome: mockModerate,
            create: mockCreate,
            assertListingWritable: async () => undefined
        };
    };
    return {
        VenueReviewService: vi.fn(listingService),
        ExperienceReviewService: vi.fn(listingService),
        AccommodationReviewService: vi.fn(function () {
            return { moderateReview: mockAccModerate, create: mockCreate };
        }),
        ServiceError: class ServiceError extends Error {
            constructor(
                public readonly code: string,
                message: string
            ) {
                super(message);
            }
        }
    };
});

await import('../../../src/routes/venue/reviews/admin/moderate.js');
await import('../../../src/routes/experience/reviews/admin/moderate.js');
await import('../../../src/routes/accommodation/reviews/admin/moderate.js');
await import('../../../src/routes/venue/protected/createReview.js');
await import('../../../src/routes/experience/protected/createReview.js');
await import('../../../src/routes/accommodation/reviews/protected/create.js');

const REVIEW_ID = '11111111-1111-4111-8111-111111111111';
const LISTING_ID = '22222222-2222-4222-8222-222222222222';

const handlerFor = (key: string): Handler => {
    const handler = handlers.get(key);
    if (!handler) throw new Error(`no handler captured for ${key} (have: ${[...handlers.keys()]})`);
    return handler;
};

const MODERATE = [
    { vertical: 'venue', key: 'Venue Reviews|Admin/{id}/moderate' },
    { vertical: 'experience', key: 'Experience Reviews|Admin/{id}/moderate' },
    { vertical: 'accommodation', key: 'Accommodation Reviews|Admin/{id}/moderate' }
] as const;

describe.each(MODERATE)('admin moderate $vertical review', ({ vertical, key }) => {
    const run = (decision: 'APPROVED' | 'REJECTED') =>
        handlerFor(key)({}, { id: REVIEW_ID }, { decision });
    const arrange = (error?: { code: string; message: string }) => {
        const review = { id: REVIEW_ID, moderationState: 'APPROVED' };
        if (vertical === 'accommodation') {
            mockAccModerate.mockResolvedValue(error ? { error } : { data: review });
        } else {
            mockModerate.mockResolvedValue(
                error ? { error } : { data: { review, transitioned: true } }
            );
        }
    };

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('hands the owner notice the moderated review after a successful decision', async () => {
        // Arrange
        arrange();

        // Act
        await run('APPROVED');

        // Assert
        expect(mockNotify).toHaveBeenCalledTimes(1);
        expect(mockNotify).toHaveBeenCalledWith({ vertical, reviewId: REVIEW_ID });
    });

    it('does not notify when the moderation itself fails', async () => {
        arrange({ code: 'NOT_FOUND', message: 'nope' });

        await expect(run('APPROVED')).rejects.toThrow('nope');

        expect(mockNotify).not.toHaveBeenCalled();
    });
});

const CREATE = [
    { vertical: 'venue', key: 'Venue, Venue Reviews' },
    { vertical: 'experience', key: 'Experience, Experience Reviews' },
    { vertical: 'accommodation', key: 'Accommodation Reviews' }
] as const;

describe.each(CREATE)('create $vertical review', ({ vertical }) => {
    const run = () => {
        const key = [...handlers.keys()].find(
            (k) => k.endsWith('/reviews') && k.toLowerCase().includes(vertical)
        );
        return handlerFor(key as string)(
            {},
            { [`${vertical}Id`]: LISTING_ID },
            { overallRating: 4, rating: {} }
        );
    };

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('hands the owner notice the new review right after it is created', async () => {
        mockCreate.mockResolvedValue({ data: { id: REVIEW_ID, moderationState: 'APPROVED' } });

        await run();

        expect(mockNotify).toHaveBeenCalledTimes(1);
        expect(mockNotify).toHaveBeenCalledWith({ vertical, reviewId: REVIEW_ID });
    });

    it('does not notify when the review could not be created', async () => {
        mockCreate.mockResolvedValue({ error: { code: 'ALREADY_EXISTS', message: 'dup' } });

        await expect(run()).rejects.toThrow('dup');

        expect(mockNotify).not.toHaveBeenCalled();
    });
});
