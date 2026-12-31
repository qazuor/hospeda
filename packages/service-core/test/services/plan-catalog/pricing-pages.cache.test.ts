import { CACHE_TAG_PRICING } from '@repo/cache-tags';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetRevalidationService } = vi.hoisted(() => ({ mockGetRevalidationService: vi.fn() }));

vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: mockGetRevalidationService
}));

import { purgePricingPagesCache } from '../../../src/services/plan-catalog/pricing-pages.cache';

describe('purgePricingPagesCache (HOS-4566)', () => {
    beforeEach(() => {
        mockGetRevalidationService.mockReset();
    });

    it('purges exactly the pricing tag, once', async () => {
        const revalidateTags = vi.fn().mockResolvedValue([]);
        mockGetRevalidationService.mockReturnValue({ revalidateTags });

        await purgePricingPagesCache({ triggeredBy: 'actor-1' });

        expect(revalidateTags).toHaveBeenCalledTimes(1);
        expect(revalidateTags).toHaveBeenCalledWith({
            tags: [CACHE_TAG_PRICING],
            triggeredBy: 'actor-1',
            trigger: 'hook',
            entityType: 'plan_catalog'
        });
    });

    it('does nothing when the revalidation service is not initialized', async () => {
        mockGetRevalidationService.mockReturnValue(undefined);
        await expect(purgePricingPagesCache({})).resolves.toBeUndefined();
    });

    it('never throws when the purge fails', async () => {
        const revalidateTags = vi.fn().mockRejectedValue(new Error('cloudflare down'));
        mockGetRevalidationService.mockReturnValue({ revalidateTags });
        await expect(purgePricingPagesCache({})).resolves.toBeUndefined();
        expect(revalidateTags).toHaveBeenCalledTimes(1);
    });
});
