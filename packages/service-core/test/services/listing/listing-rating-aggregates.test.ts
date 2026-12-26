import { describe, expect, it, vi } from 'vitest';
import { BaseListingService } from '../../../src/services/listing/base-listing.service';

/** Runs `recomputeRating` over the given rows and returns the written patch. */
async function recompute(rows: readonly Record<string, number>[]) {
    const update = vi.fn(async (_where: unknown, patch: Record<string, unknown>) => ({
        id: 'venue-id',
        ...patch
    }));
    const service = { model: { update }, _revalidationEntityType: 'venue', entityName: 'venue' };

    const result = await BaseListingService.prototype.recomputeRating.call(
        service as never,
        'venue-id',
        rows
    );

    expect(result.error).toBeUndefined();
    const [, patch] = update.mock.calls[0] ?? [];
    if (!patch) throw new Error('Expected rating update patch');
    return patch;
}

describe('BaseListingService rating recomputation (HOS-3255)', () => {
    it('averages the per-review averages, not the dimension means', async () => {
        const patch = await recompute([
            { food: 5, service: 4, ambiance: 4, value: 4, averageRating: 4.25 },
            { service: 3, averageRating: 3 }
        ]);

        expect(patch.averageRating).toBe(3.63);
        expect(patch.reviewsCount).toBe(2);
    });

    it('averages each dimension over the reviews that rated it', async () => {
        const patch = await recompute([
            { food: 4, service: 5, averageRating: 4.5 },
            { drinks: 2, service: 3, averageRating: 2.5 }
        ]);

        expect(patch.rating).toEqual({
            food: { average: 4, count: 1 },
            drinks: { average: 2, count: 1 },
            service: { average: 4, count: 2 }
        });
    });

    it('zeroes the aggregates with no approved review', async () => {
        const patch = await recompute([]);

        expect(patch).toEqual({ reviewsCount: 0, averageRating: 0, rating: null });
    });
});
