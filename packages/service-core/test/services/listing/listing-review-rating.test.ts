/**
 * The rating recompute shared by the venue and experience review services, and the purge
 * of the public page that follows it (HOS-3116): every review write that changes what the
 * page shows (create, moderation decision, delete, restore) goes through it.
 */
import { ModerationStatusEnum, PublicationStatusEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockSchedule } = vi.hoisted(() => ({ mockSchedule: vi.fn() }));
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
        const findAll = vi.fn().mockResolvedValue({
            items: [{ rating: { service: 3 }, overallRating: 4 }]
        });
        const recomputeRating = vi.fn().mockResolvedValue({ data: recomputed });
        const run = () =>
            recomputeListingReviewRating({
                entityType,
                listingId: LISTING_ID,
                listingKey,
                model: { findAll },
                service: { recomputeRating },
                toRatingRow: (raw) => ({ ...(raw.rating as object), overallRating: 4 }),
                ctx: {}
            });
        return { findAll, recomputeRating, run };
    };

    beforeEach(() => {
        mockSchedule.mockReset();
    });

    it('recomputes from the APPROVED, non-deleted reviews of the listing', async () => {
        const { findAll, recomputeRating, run } = build(listing());

        await run();

        expect(findAll).toHaveBeenCalledWith(
            {
                [listingKey]: LISTING_ID,
                moderationState: ModerationStatusEnum.APPROVED,
                deletedAt: null
            },
            { pageSize: 10000 },
            undefined,
            undefined
        );
        expect(recomputeRating).toHaveBeenCalledWith(
            LISTING_ID,
            [{ service: 3, overallRating: 4 }],
            undefined
        );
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
        const { findAll, recomputeRating, run } = build(listing());
        findAll.mockRejectedValue(new Error('db down'));

        await expect(run()).resolves.toBeUndefined();
        expect(recomputeRating).not.toHaveBeenCalled();
    });
});
