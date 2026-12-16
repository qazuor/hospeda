/**
 * GET /users/me/received-listing-reviews (HOS-3050): the owner-wide list of the
 * reviews received on the caller's venues or experiences.
 *
 * Pattern: mock `createProtectedRoute` to capture the raw handler and invoke it.
 *
 * @module test/routes/user/received-listing-reviews
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { captured, listVenue, listExperience, mockKeys } = vi.hoisted(() => ({
    captured: { handler: undefined as undefined | ((...args: unknown[]) => Promise<unknown>) },
    listVenue: vi.fn(),
    listExperience: vi.fn(),
    mockKeys: vi.fn()
}));

vi.mock('../../../src/utils/route-factory', () => ({
    createProtectedRoute: vi.fn((config: { handler: (...args: unknown[]) => Promise<unknown> }) => {
        captured.handler = config.handler;
        return config.handler;
    })
}));
vi.mock('../../../src/utils/actor', () => ({ getActorFromContext: () => ({ id: 'owner-1' }) }));
vi.mock('../../../src/utils/listing-access/user-gate', () => ({ readEffectiveKeys: mockKeys }));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));
vi.mock('@repo/service-core', () => ({
    VenueReviewReplyService: vi.fn(function () {
        return { listReceivedByOwner: listVenue };
    }),
    ExperienceReviewReplyService: vi.fn(function () {
        return { listReceivedByOwner: listExperience };
    }),
    ServiceError: class ServiceError extends Error {
        constructor(
            public readonly code: string,
            message: string
        ) {
            super(message);
        }
    }
}));

await import('../../../src/routes/user/protected/received-listing-reviews.js');

const ROW = {
    id: '11111111-1111-4111-8111-111111111111',
    listingId: '22222222-2222-4222-8222-222222222222',
    listingName: 'Parrilla',
    listingSlug: 'parrilla',
    title: 'Muy buena',
    content: 'Excelente',
    averageRating: 4.5,
    createdAt: new Date('2026-12-01T00:00:00Z'),
    reviewerDisplayName: 'Ana',
    reviewerFirstName: null,
    reviewerLastName: null,
    replyId: null,
    replyContent: null,
    replyModerationState: null,
    replyCreatedAt: null,
    replyEditedAt: null
};

const call = (query: Record<string, unknown>) =>
    (captured.handler as NonNullable<typeof captured.handler>)({}, {}, {}, query);

beforeEach(() => {
    vi.clearAllMocks();
    listVenue.mockResolvedValue({ data: { items: [ROW], total: 1 } });
    listExperience.mockResolvedValue({ data: { items: [], total: 0 } });
    mockKeys.mockResolvedValue({ respond_reviews: true });
});

describe('received-listing-reviews handler', () => {
    it('lists the venue reviews with the listing they are on and the plan gate', async () => {
        // Act
        const result = (await call({ vertical: 'venue' })) as {
            items: Array<Record<string, unknown>>;
            total: number;
            canRespond: boolean;
        };

        // Assert
        expect(listVenue).toHaveBeenCalledWith(
            expect.objectContaining({ actor: { id: 'owner-1' }, page: 1, pageSize: 10 })
        );
        expect(listExperience).not.toHaveBeenCalled();
        expect(result.total).toBe(1);
        expect(result.canRespond).toBe(true);
        expect(result.items[0]).toMatchObject({
            id: ROW.id,
            listingId: ROW.listingId,
            listingName: 'Parrilla',
            listingSlug: 'parrilla',
            reviewerName: 'Ana',
            reply: null
        });
        expect(mockKeys).toHaveBeenCalledWith({
            userId: 'owner-1',
            vertical: 'venue',
            keys: ['respond_reviews']
        });
    });

    it('reads the experience service and the experience plan for vertical=experience', async () => {
        await call({ vertical: 'experience', unanswered: 'true' });

        expect(listExperience).toHaveBeenCalledWith(expect.objectContaining({ unanswered: true }));
        expect(listVenue).not.toHaveBeenCalled();
        expect(mockKeys).toHaveBeenCalledWith(expect.objectContaining({ vertical: 'experience' }));
    });

    it('reports canRespond false when the plan does not sell respond_reviews', async () => {
        mockKeys.mockResolvedValue({ respond_reviews: false });

        const result = (await call({ vertical: 'venue' })) as { canRespond: boolean };

        expect(result.canRespond).toBe(false);
    });

    it('projects the live reply of a review', async () => {
        listVenue.mockResolvedValue({
            data: {
                items: [
                    {
                        ...ROW,
                        replyId: '33333333-3333-4333-8333-333333333333',
                        replyContent: 'Gracias',
                        replyModerationState: 'APPROVED',
                        replyCreatedAt: new Date('2026-12-02T00:00:00Z'),
                        replyEditedAt: null
                    }
                ],
                total: 1
            }
        });

        const result = (await call({ vertical: 'venue' })) as {
            items: Array<{ reply: Record<string, unknown> | null }>;
        };

        expect(result.items[0]?.reply).toMatchObject({ content: 'Gracias', reviewId: ROW.id });
    });

    it('rejects a missing or unsupported vertical before touching a service', async () => {
        await expect(call({})).rejects.toThrow();
        await expect(call({ vertical: 'accommodation' })).rejects.toThrow();

        expect(listVenue).not.toHaveBeenCalled();
        expect(listExperience).not.toHaveBeenCalled();
    });

    it('surfaces a service error as a ServiceError', async () => {
        listVenue.mockResolvedValue({ error: { code: 'INTERNAL_ERROR', message: 'boom' } });

        await expect(call({ vertical: 'venue' })).rejects.toThrow('boom');
    });
});
