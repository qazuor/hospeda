/**
 * The rating recompute shared by the venue and experience review services, and the purge
 * of the public page that follows it (HOS-3116): every review write that changes what the
 * page shows (create, moderation decision, delete, restore) goes through it.
 */
import { ModerationStatusEnum, PublicationStatusEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSchedule, mockError } = vi.hoisted(() => ({
    mockSchedule: vi.fn(),
    mockError: vi.fn()
}));
vi.mock('@repo/logger', async (original) => {
    const actual = await original<typeof import('@repo/logger')>();
    return { ...actual, createLogger: () => ({ error: mockError }) };
});
vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: () => ({ scheduleRevalidation: mockSchedule })
}));

import { recomputeListingReviewRating } from '../../../src/services/listing/listing-review-rating';

const LISTING_ID = '00000000-0000-4000-a000-000000000002';
const listing = (overrides: Record<string, unknown> = {}) => ({
    id: LISTING_ID,
    slug: 'the-listing',
    destinationId: null,
    publicationStatus: PublicationStatusEnum.PUBLISHED,
    ...overrides
});

const CASES = [
    { entityType: 'venue', listingKey: 'venueId' },
    { entityType: 'experience', listingKey: 'experienceId' }
] as const;

describe.each(CASES)('recomputeListingReviewRating ($entityType)', ({ entityType, listingKey }) => {
    const build = (recomputed: unknown) => {
        const reviews = Array.from({ length: 250 }, (_, index) => ({
            rating: { service: 3 },
            averageRating: index < 200 ? 4 : 5
        }));
        const findAll = vi.fn().mockResolvedValue({ items: reviews.slice(0, 200) });
        const findAllRows = vi.fn().mockResolvedValue(reviews);
        const model = { findAll, findAllRows };
        const recomputeRating = vi.fn().mockResolvedValue({ data: recomputed });
        const run = () =>
            recomputeListingReviewRating({
                entityType,
                listingId: LISTING_ID,
                listingKey,
                model,
                service: { recomputeRating },
                ctx: {}
            });
        return { findAll, findAllRows, recomputeRating, run };
    };

    beforeEach(() => {
        mockSchedule.mockReset();
        mockError.mockClear();
    });

    it('recomputes from all 250 APPROVED, non-deleted reviews of the listing', async () => {
        const { findAllRows, recomputeRating, run } = build(listing());

        await run();

        expect(recomputeRating.mock.calls[0]?.[1]).toHaveLength(250);
        expect(findAllRows).toHaveBeenCalledWith({
            where: {
                [listingKey]: LISTING_ID,
                moderationState: ModerationStatusEnum.APPROVED,
                deletedAt: null
            },
            maxRows: 10000,
            tx: undefined
        });
        expect(recomputeRating.mock.calls[0]?.[1]?.[249]).toEqual({ service: 3, averageRating: 5 });
    });

    it('purges the public page of the listing after the recompute', async () => {
        const { run } = build(listing());

        await run();

        expect(mockSchedule).toHaveBeenCalledTimes(1);
        expect(mockSchedule).toHaveBeenCalledWith(
            expect.objectContaining({ entityType, id: LISTING_ID, slug: 'the-listing' })
        );
    });

    it('purges nothing for a listing that is not public', async () => {
        const { run } = build(listing({ publicationStatus: PublicationStatusEnum.DRAFT }));

        await run();

        expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('purges nothing when the recompute produced no listing', async () => {
        const { run } = build(null);

        await run();

        expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('never fails the review write when scheduling the purge throws', async () => {
        const { run } = build(listing());
        mockSchedule.mockImplementation(() => {
            throw new Error('cloudflare down');
        });

        await expect(run()).resolves.toBeUndefined();
    });

    it('never fails the review write when reading the reviews throws', async () => {
        const { findAll, findAllRows, recomputeRating, run } = build(listing());
        const error = new Error('db down');
        findAll.mockRejectedValue(error);
        findAllRows.mockRejectedValue(error);

        await expect(run()).resolves.toBeUndefined();
        expect(recomputeRating).not.toHaveBeenCalled();
        expect(mockError).toHaveBeenCalledWith(
            { entityType, listingId: LISTING_ID, error },
            expect.any(String)
        );
    });

    it('logs a returned recompute error without scheduling a purge', async () => {
        const { recomputeRating, run } = build(null);
        const error = { code: 'INTERNAL_ERROR', message: 'rating write failed' };
        recomputeRating.mockResolvedValue({ error });

        await expect(run()).resolves.toBeUndefined();
        expect(mockSchedule).not.toHaveBeenCalled();
        expect(mockError).toHaveBeenCalledWith(
            { entityType, listingId: LISTING_ID, error },
            expect.any(String)
        );
    });
});
