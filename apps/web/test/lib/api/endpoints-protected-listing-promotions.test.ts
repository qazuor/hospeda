/**
 * HOS-2705: venue and experience owner promotions share one endpoint factory;
 * only the collection segment differs.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { experiencePromotionsApi, venuePromotionsApi } from '@/lib/api/endpoints-protected';

const client = vi.hoisted(() => ({
    getProtected: vi.fn(),
    postProtected: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn()
}));
vi.mock('@/lib/api/client', () => ({ apiClient: client }));

describe.each([
    ['venue', venuePromotionsApi, 'venues'],
    ['experience', experiencePromotionsApi, 'experiences']
] as const)('%s promotions api', (_name, api, segment) => {
    const base = `/api/v1/protected/${segment}/listing-1/promotions`;

    beforeEach(() => vi.clearAllMocks());

    it('lists, creates, replaces, patches and deletes under its own collection', async () => {
        // Arrange
        const body = { title: 'x' };

        // Act
        await api.list({ id: 'listing-1' });
        await api.create({ id: 'listing-1', body });
        await api.update({ id: 'listing-1', promotionId: 'p-1', body });
        await api.patch({ id: 'listing-1', promotionId: 'p-1', body });
        await api.remove({ id: 'listing-1', promotionId: 'p-1' });

        // Assert
        expect(client.getProtected).toHaveBeenCalledWith({ path: base });
        expect(client.postProtected).toHaveBeenCalledWith({ path: base, body });
        expect(client.put).toHaveBeenCalledWith({ path: `${base}/p-1`, body });
        expect(client.patch).toHaveBeenCalledWith({ path: `${base}/p-1`, body });
        expect(client.delete).toHaveBeenCalledWith({ path: `${base}/p-1` });
    });
});
