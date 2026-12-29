/**
 * @file nominatim-geocoding.test.ts
 * @description HOS-4515 — a destination whose name is also its department
 * (Federación) must pin the street inside the city, not in another town.
 * Payloads are trimmed copies of real Nominatim answers.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { geocodeForward } from '@/components/entity-form/fields/nominatim-geocoding';

const VILLA_DEL_ROSARIO = {
    lat: '-30.7972095',
    lon: '-57.9138920',
    display_name: 'San Martín, Villa del Rosario, Departamento Federación',
    address: { road: 'San Martín', village: 'Villa del Rosario' }
};
const SANTA_ANA = {
    lat: '-30.8988427',
    lon: '-57.9315719',
    display_name: 'San Martín, Santa Ana, Departamento Federación',
    address: { road: 'San Martín', village: 'Santa Ana' }
};
const FEDERACION = {
    lat: '-30.9989777',
    lon: '-57.9209582',
    display_name: 'Avenida San Martín, Federación',
    address: { road: 'Avenida San Martín', town: 'Federación' }
};

const stubSearch = (results: readonly unknown[]) => {
    const fetchMock = vi.fn(async (_url: string) => ({ ok: true, json: async () => results }));
    vi.stubGlobal('fetch', fetchMock);
    return () => new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams;
};

const PARAMS = {
    street: 'San Martín',
    number: '100',
    city: 'Federación',
    state: 'Entre Ríos',
    country: 'Argentina',
    locality: 'Federación',
    near: { lat: -30.9833, lng: -57.9167 }
};

afterEach(() => vi.unstubAllGlobals());

describe('geocodeForward — inside the destination city (HOS-4515)', () => {
    it('skips other towns and takes the result in the city', async () => {
        stubSearch([VILLA_DEL_ROSARIO, SANTA_ANA, FEDERACION]);

        const result = await geocodeForward(PARAMS);

        expect(result).toMatchObject({ lat: -30.9989777, lng: -57.9209582 });
    });

    it('bounds the search to the area around the destination', async () => {
        const searchParams = stubSearch([FEDERACION]);

        await geocodeForward(PARAMS);

        expect(searchParams().get('viewbox')).toBe('-58.0167,-30.8833,-57.8167,-31.0833');
        expect(searchParams().get('bounded')).toBe('1');
        expect(searchParams().get('state')).toBe('Entre Ríos');
    });

    it('returns null when no result is in the city', async () => {
        stubSearch([VILLA_DEL_ROSARIO, SANTA_ANA]);

        expect(await geocodeForward(PARAMS)).toBeNull();
    });

    it('accepts the OSM municipal boundary name of the city', async () => {
        stubSearch([
            {
                ...FEDERACION,
                address: { city: 'Límite de Ejido de Municipio de Gualeguaychú' }
            }
        ]);

        const result = await geocodeForward({ ...PARAMS, locality: 'Gualeguaychu' });

        expect(result).not.toBeNull();
    });

    it.each([
        ['Ibicuy', 'Puerto Ibicuy'],
        ['Libertad', 'Pueblo Libertad'],
        ['Elisa', 'Villa Elisa'],
        ['Avellaneda', 'Colonia Avellaneda']
    ])('accepts %s answered as «%s»', async (locality, village) => {
        stubSearch([{ ...FEDERACION, address: { village } }]);

        const result = await geocodeForward({ ...PARAMS, locality });

        expect(result).not.toBeNull();
    });

    it.each([
        'San José de Federación',
        'Puerto Federación Norte',
        'Federacioncita'
    ])('rejects the other town «%s» that contains the name', async (village) => {
        stubSearch([{ ...FEDERACION, address: { village } }]);

        expect(await geocodeForward(PARAMS)).toBeNull();
    });

    it('accepts a result naming no town inside the bounded area', async () => {
        stubSearch([{ ...FEDERACION, address: { road: 'Avenida San Martín' } }]);

        expect(await geocodeForward(PARAMS)).not.toBeNull();
    });

    it('rejects a result naming no town when the search is not bounded', async () => {
        stubSearch([{ ...FEDERACION, address: { road: 'Avenida San Martín' } }]);

        expect(await geocodeForward({ ...PARAMS, near: undefined })).toBeNull();
    });

    it('prefers the requested house number among results in the city', async () => {
        stubSearch([
            FEDERACION,
            { ...FEDERACION, lat: '-31.0', address: { town: 'Federación', house_number: '100' } }
        ]);

        const result = await geocodeForward(PARAMS);

        expect(result).toMatchObject({ lat: -31, matchedHouseNumber: '100' });
    });
});
