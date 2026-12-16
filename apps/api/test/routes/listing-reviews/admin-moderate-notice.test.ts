/**
 * The admin moderate routes of venue and experience reviews notify the listing
 * owner exactly when a review becomes public (HOS-3050).
 *
 * Pattern: mock `createAdminRoute` to capture the raw handler and invoke it.
 *
 * @module test/routes/listing-reviews/admin-moderate-notice
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { handlers, mockModerate, mockNotify } = vi.hoisted(() => ({
    handlers: new Map<string, (ctx: unknown, params: unknown, body: unknown) => Promise<unknown>>(),
    mockModerate: vi.fn(),
    mockNotify: vi.fn()
}));

vi.mock('../../../src/utils/route-factory', () => ({
    createAdminRoute: vi.fn(
        (config: {
            path: string;
            tags: string[];
            handler: (ctx: unknown, params: unknown, body: unknown) => Promise<unknown>;
        }) => {
            handlers.set(config.tags[0] as string, config.handler);
            return config.handler;
        }
    )
}));
vi.mock('../../../src/utils/actor', () => ({ getActorFromContext: () => ({ id: 'admin' }) }));
vi.mock('../../../src/lib/listing-review-notifications', () => ({
    notifyListingReviewApproved: mockNotify
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));
vi.mock('@repo/service-core', () => {
    const service = function () {
        return { moderateReviewWithOutcome: mockModerate };
    };
    return {
        VenueReviewService: vi.fn(service),
        ExperienceReviewService: vi.fn(service),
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

const REVIEW_ID = '11111111-1111-4111-8111-111111111111';
const LISTING_ID = '22222222-2222-4222-8222-222222222222';

const CASES = [
    { vertical: 'venue', tag: 'Venue Reviews', idField: 'venueId' },
    { vertical: 'experience', tag: 'Experience Reviews', idField: 'experienceId' }
] as const;

describe.each(CASES)('admin moderate $vertical review', ({ vertical, tag, idField }) => {
    const run = (decision: 'APPROVED' | 'REJECTED') =>
        (handlers.get(tag) as NonNullable<ReturnType<typeof handlers.get>>)(
            {},
            { id: REVIEW_ID },
            { decision }
        );
    const updated = (moderationState: string) => ({
        id: REVIEW_ID,
        [idField]: LISTING_ID,
        moderationState,
        lifecycleState: 'ACTIVE',
        averageRating: 4
    });

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('hands the owner notice the outcome of the conditional write, not a prior read', async () => {
        // Arrange
        mockModerate.mockResolvedValue({
            data: { review: updated('APPROVED'), transitioned: true }
        });

        // Act
        await run('APPROVED');

        // Assert
        expect(mockNotify).toHaveBeenCalledTimes(1);
        expect(mockNotify).toHaveBeenCalledWith({
            vertical,
            listingId: LISTING_ID,
            transitioned: true,
            review: expect.objectContaining({ moderationState: 'APPROVED' })
        });
    });

    it('passes the post-decision state so a rejection is never announced', async () => {
        mockModerate.mockResolvedValue({
            data: { review: updated('REJECTED'), transitioned: true }
        });

        await run('REJECTED');

        expect(mockNotify).toHaveBeenCalledWith(
            expect.objectContaining({
                review: expect.objectContaining({ moderationState: 'REJECTED' })
            })
        );
    });

    it('passes transitioned=false through when another decision already won the write', async () => {
        mockModerate.mockResolvedValue({
            data: { review: updated('APPROVED'), transitioned: false }
        });

        await run('APPROVED');

        expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ transitioned: false }));
    });

    it('does not notify when the moderation itself fails', async () => {
        mockModerate.mockResolvedValue({ error: { code: 'NOT_FOUND', message: 'nope' } });

        await expect(run('APPROVED')).rejects.toThrow('nope');

        expect(mockNotify).not.toHaveBeenCalled();
    });
});
