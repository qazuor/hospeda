import { afterEach, describe, expect, it, vi } from 'vitest';
import { accommodationsApi, destinationsApi } from '@/lib/api/endpoints';
import { readNearbyStays, selectNearbyStays } from '@/lib/events/nearby-stays';

vi.mock('@/lib/api/endpoints', () => ({
    accommodationsApi: { list: vi.fn() },
    destinationsApi: { getById: vi.fn() }
}));
vi.mock('@/lib/api/transforms', () => ({
    toAccommodationCardProps: ({ item }: { item: unknown }) => item
}));

const list = vi.mocked(accommodationsApi.list);
const getById = vi.mocked(destinationsApi.getById);
const stays = (...slugs: string[]) => slugs.map((slug) => ({ slug }));
const resultWith = (...slugs: string[]) => ({ ok: true, data: { items: stays(...slugs) } });
const destinationId = '5c38e4a6-961e-4abe-9cda-d2f5fd9f02f9';

afterEach(() => vi.resetAllMocks());

describe('nearby event stays', () => {
    it('takes local stays first, deduplicates and respects proximity order and the cap', () => {
        const local = stays('local-1', 'local-2');
        const nearby = stays('local-2', 'near-1', 'near-2', 'near-3');

        const result = selectNearbyStays({ local, nearby });

        expect(result.stays).toEqual(stays('local-1', 'local-2', 'near-1', 'near-2'));
    });

    it('fills from the existing distance-sorted search using the destination center if needed', async () => {
        list.mockResolvedValueOnce(resultWith('local')).mockResolvedValueOnce(
            resultWith('local', 'nearest', 'farther')
        );
        getById.mockResolvedValueOnce({
            ok: true,
            data: { location: { coordinates: { lat: '-32.2', long: '-58.1' } } }
        });

        const result = await readNearbyStays({ location: { destinationId }, locale: 'en' });

        expect(list).toHaveBeenNthCalledWith(1, { destinationId, pageSize: 4 });
        expect(list).toHaveBeenNthCalledWith(2, {
            latitude: -32.2,
            longitude: -58.1,
            radius: 50,
            sortBy: 'distance',
            sortOrder: 'asc',
            pageSize: 7
        });
        expect(result.cards).toEqual(stays('local', 'nearest', 'farther'));
    });

    it('returns a destination-filtered fallback when neither search finds a stay', async () => {
        list.mockResolvedValue(resultWith());

        const result = await readNearbyStays({
            location: { destinationId, coordinates: { lat: '-32.3', long: '-58.2' } },
            locale: 'pt'
        });

        expect(result).toEqual({
            cards: [],
            fallbackHref: `/pt/alojamientos/?destinationIds=${destinationId}`,
            degraded: false
        });
        expect(getById).not.toHaveBeenCalled();
    });

    it('does not widen the search when the host destination already fills the block', async () => {
        list.mockResolvedValueOnce(resultWith('a', 'b', 'c', 'd'));

        const result = await readNearbyStays({ location: { destinationId }, locale: 'es' });

        expect(result.cards).toHaveLength(4);
        expect(list).toHaveBeenCalledTimes(1);
        expect(getById).not.toHaveBeenCalled();
    });

    it('reads the linked name for SEO even when the host destination fills the block', async () => {
        // Arrange
        list.mockResolvedValueOnce(resultWith('a', 'b', 'c', 'd'));
        getById.mockResolvedValueOnce({ ok: true, data: { name: 'Federación' } });

        // Act
        const result = await readNearbyStays({
            location: { destinationId },
            locale: 'es',
            includeDestinationName: true
        });

        // Assert
        expect(result.destinationName).toBe('Federación');
        expect(getById).toHaveBeenCalledExactlyOnceWith({ id: destinationId });
        expect(list).toHaveBeenCalledTimes(1);
    });
});
