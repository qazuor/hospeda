/**
 * @file destination-geocode-context.test.ts
 * @description HOS-4515 — what the address search reads from the destination.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadDestinationGeocodeContext } from '@/components/entity-form/fields/entity-selects/utils/destination-api.utils';
import { fetchApi } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const answer = (destination: unknown) => {
    vi.mocked(fetchApi).mockResolvedValue({ data: { data: [destination] } } as never);
};

beforeEach(() => vi.mocked(fetchApi).mockReset());

describe('loadDestinationGeocodeContext', () => {
    it('parses the stored lat/long strings into the centre', async () => {
        answer({
            name: 'Federación',
            location: {
                state: 'Entre Ríos',
                country: 'Argentina',
                coordinates: { lat: '-30.9833', long: '-57.9167' }
            }
        });

        const context = await loadDestinationGeocodeContext({ id: 'dest-1' });

        expect(context).toEqual({
            name: 'Federación',
            state: 'Entre Ríos',
            country: 'Argentina',
            center: { lat: -30.9833, lng: -57.9167 }
        });
        expect(fetchApi).toHaveBeenCalledWith(
            expect.objectContaining({
                body: { ids: ['dest-1'], fields: ['id', 'name', 'location'] }
            })
        );
    });

    it.each([
        ['no location', undefined],
        ['no coordinates', { state: 'Entre Ríos', coordinates: null }],
        ['an unreadable coordinate', { coordinates: { lat: '-30.9', long: '' } }]
    ])('has no centre with %s', async (_case, location) => {
        answer({ name: 'Federación', location });

        const context = await loadDestinationGeocodeContext({ id: 'dest-1' });

        expect(context?.name).toBe('Federación');
        expect(context?.center).toBeUndefined();
    });

    it('returns null when the destination does not exist', async () => {
        answer(null);

        expect(await loadDestinationGeocodeContext({ id: 'dest-1' })).toBeNull();
    });
});
