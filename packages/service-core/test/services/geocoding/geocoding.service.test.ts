/**
 * @fileoverview Unit tests for the geocoding service (SPEC-097, Phase 6).
 * Mocks fetch to verify URL construction, header forwarding, error handling,
 * caching, and rate-limit throttling without network access.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    __resetGeocodingCacheForTests,
    GeocodingUnavailableError,
    geocodingAutocomplete,
    geocodingForward,
    geocodingReverse
} from '../../../src/services/geocoding/geocoding.service';

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock('@repo/logger', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/logger')>()),
    createLogger: () => ({ warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() })
}));

const userAgent = 'Hospeda/1.0 (test@hospeda.com.ar)';

const photonResponse = {
    features: [
        {
            geometry: { coordinates: [-58.0429, -30.7521] as [number, number] },
            properties: {
                name: 'Plaza',
                street: 'Av. Belgrano',
                housenumber: '123',
                city: 'Concepción del Uruguay',
                state: 'Entre Ríos',
                country: 'Argentina',
                postcode: '3260'
            }
        }
    ]
};

const nominatimResult = [
    {
        lat: '-30.7521',
        lon: '-58.0429',
        display_name: 'Av. Belgrano 123, Concepción del Uruguay, Entre Ríos',
        address: {
            road: 'Av. Belgrano',
            house_number: '123',
            city: 'Concepción del Uruguay',
            state: 'Entre Ríos',
            country: 'Argentina',
            postcode: '3260'
        }
    }
];

function createOkResponse(body: unknown): Response {
    return {
        ok: true,
        status: 200,
        json: async () => body
    } as unknown as Response;
}

function createErrorResponse(): Response {
    return { ok: false, status: 503, json: async () => ({}) } as unknown as Response;
}

beforeEach(() => {
    __resetGeocodingCacheForTests();
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe('geocodingAutocomplete (Photon)', () => {
    it.each([
        ['es', 'default'],
        ['pt', 'default'],
        [undefined, 'default'],
        ['en', 'en']
    ])('asks Photon for a language it supports (locale %s)', async (locale, lang) => {
        const fetchFn = vi.fn().mockResolvedValue(createOkResponse(photonResponse));

        await geocodingAutocomplete(
            { query: 'Urquiza Concordia', locale },
            { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
        );

        const [url] = fetchFn.mock.calls[0] as [string, RequestInit];
        expect(new URL(url).searchParams.get('lang')).toBe(lang);
    });

    it('logs a Photon rejection without the query and reports the provider unavailable', async () => {
        warn.mockClear();
        const fetchFn = vi.fn().mockResolvedValue({ ok: false, status: 400 });

        await expect(
            geocodingAutocomplete(
                { query: 'Urquiza 600', locale: 'es' },
                { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
            )
        ).rejects.toMatchObject({
            name: 'GeocodingUnavailableError',
            provider: 'photon',
            status: 400
        });
        expect(warn).toHaveBeenCalledWith(
            { provider: 'photon', status: 400, lang: 'default' },
            'Geocoding autocomplete rejected by the provider'
        );
        expect(JSON.stringify(warn.mock.calls)).not.toContain('Urquiza');
    });

    it('returns mapped suggestions when Photon responds OK', async () => {
        const fetchFn = vi.fn().mockResolvedValue(createOkResponse(photonResponse));

        const result = await geocodingAutocomplete(
            { query: 'Av. Belgrano' },
            { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
        );

        expect(result).toHaveLength(1);
        expect(result[0]).toMatchObject({
            lat: -30.7521,
            lng: -58.0429,
            street: 'Av. Belgrano',
            number: '123',
            city: 'Concepción del Uruguay'
        });
        expect(result[0]?.label).toContain('Av. Belgrano');
        expect(fetchFn).toHaveBeenCalledTimes(1);
        const firstCall = fetchFn.mock.calls[0] as [string, RequestInit];
        const [url, options] = firstCall;
        expect(url).toContain('photon.komoot.io');
        expect(url).toContain('lang=default');
        expect(options.headers).toMatchObject({ 'User-Agent': userAgent });
    });

    it('returns an empty array for queries shorter than 3 chars (no network)', async () => {
        const fetchFn = vi.fn();
        const result = await geocodingAutocomplete(
            { query: 'ab' },
            { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
        );
        expect(result).toEqual([]);
        expect(fetchFn).not.toHaveBeenCalled();
    });

    it('throws GeocodingUnavailableError on a non-OK response, distinct from no match', async () => {
        const fetchFn = vi.fn().mockResolvedValue(createErrorResponse());
        await expect(
            geocodingAutocomplete(
                { query: 'Av. Belgrano' },
                { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
            )
        ).rejects.toBeInstanceOf(GeocodingUnavailableError);
    });

    it('throws GeocodingUnavailableError on a network exception', async () => {
        const fetchFn = vi.fn().mockRejectedValue(new Error('network'));
        await expect(
            geocodingAutocomplete(
                { query: 'Av. Belgrano' },
                { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
            )
        ).rejects.toBeInstanceOf(GeocodingUnavailableError);
    });

    it('returns an empty array when Photon answers with no features', async () => {
        const fetchFn = vi.fn().mockResolvedValue(createOkResponse({ features: [] }));
        const result = await geocodingAutocomplete(
            { query: 'zzqxwv inexistente' },
            { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
        );
        expect(result).toEqual([]);
    });

    it('does not cache a provider failure: the next identical query asks again', async () => {
        const fetchFn = vi
            .fn()
            .mockResolvedValueOnce(createErrorResponse())
            .mockResolvedValueOnce(createOkResponse(photonResponse));
        const deps = { fetchFn: fetchFn as unknown as typeof fetch, userAgent };

        await expect(geocodingAutocomplete({ query: 'Belgrano' }, deps)).rejects.toBeInstanceOf(
            GeocodingUnavailableError
        );
        const retry = await geocodingAutocomplete({ query: 'Belgrano' }, deps);

        expect(retry).toHaveLength(1);
        expect(fetchFn).toHaveBeenCalledTimes(2);
    });

    it('caches identical queries (single fetch call across two invocations)', async () => {
        const fetchFn = vi.fn().mockResolvedValue(createOkResponse(photonResponse));
        const deps = { fetchFn: fetchFn as unknown as typeof fetch, userAgent };

        const a = await geocodingAutocomplete({ query: 'Belgrano' }, deps);
        const b = await geocodingAutocomplete({ query: 'Belgrano' }, deps);

        expect(a).toEqual(b);
        expect(fetchFn).toHaveBeenCalledTimes(1);
    });
});

describe('geocodingForward (Nominatim)', () => {
    it('returns the first Nominatim result mapped to a suggestion', async () => {
        const fetchFn = vi.fn().mockResolvedValue(createOkResponse(nominatimResult));

        const result = await geocodingForward(
            { query: 'Av. Belgrano 123' },
            { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
        );

        expect(result).not.toBeNull();
        expect(result?.lat).toBe(-30.7521);
        expect(result?.lng).toBe(-58.0429);
        expect(result?.street).toBe('Av. Belgrano');
        const firstCall = fetchFn.mock.calls[0] as [string, RequestInit];
        const [url, options] = firstCall;
        expect(url).toContain('nominatim.openstreetmap.org/search');
        expect(url).toContain('countrycodes=ar');
        expect(options.headers).toMatchObject({ 'User-Agent': userAgent });
    });

    it('returns null when Nominatim has no matches', async () => {
        const fetchFn = vi.fn().mockResolvedValue(createOkResponse([]));
        const result = await geocodingForward(
            { query: 'something not findable xyz' },
            { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
        );
        expect(result).toBeNull();
    });

    it('throws GeocodingUnavailableError on a non-OK response and does not cache it', async () => {
        const fetchFn = vi
            .fn()
            .mockResolvedValueOnce(createErrorResponse())
            .mockResolvedValueOnce(createOkResponse(nominatimResult));
        const deps = { fetchFn: fetchFn as unknown as typeof fetch, userAgent };

        await expect(geocodingForward({ query: 'Av. Belgrano 123' }, deps)).rejects.toMatchObject({
            provider: 'nominatim',
            status: 503
        });
        const retry = await geocodingForward({ query: 'Av. Belgrano 123' }, deps);

        expect(retry?.street).toBe('Av. Belgrano');
        expect(fetchFn).toHaveBeenCalledTimes(2);
    });
});

describe('geocodingReverse (Nominatim)', () => {
    it('returns address for valid coordinates', async () => {
        const fetchFn = vi.fn().mockResolvedValue(createOkResponse(nominatimResult[0]));
        const result = await geocodingReverse(
            { lat: -30.7521, lng: -58.0429 },
            { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
        );
        expect(result?.street).toBe('Av. Belgrano');
        const firstCall = fetchFn.mock.calls[0] as [string, RequestInit];
        expect(firstCall[0]).toContain('reverse');
    });

    it('returns null for non-finite coordinates without making any request', async () => {
        const fetchFn = vi.fn();
        const result = await geocodingReverse(
            { lat: Number.NaN, lng: 0 },
            { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
        );
        expect(result).toBeNull();
        expect(fetchFn).not.toHaveBeenCalled();
    });
});

describe('geocodingReverse provider failures', () => {
    it('throws GeocodingUnavailableError on a network exception', async () => {
        const fetchFn = vi.fn().mockRejectedValue(new Error('network'));
        await expect(
            geocodingReverse(
                { lat: -32.48, lng: -58.23 },
                { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
            )
        ).rejects.toBeInstanceOf(GeocodingUnavailableError);
    });

    it('throws GeocodingUnavailableError on a non-OK response', async () => {
        const fetchFn = vi.fn().mockResolvedValue(createErrorResponse());
        await expect(
            geocodingReverse(
                { lat: -32.48, lng: -58.23 },
                { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
            )
        ).rejects.toMatchObject({ provider: 'nominatim', status: 503 });
    });
});

describe('unexpected provider bodies are failures, never a cached no-match', () => {
    it('autocomplete: a 200 without features throws and is not cached', async () => {
        const fetchFn = vi
            .fn()
            .mockResolvedValueOnce(createOkResponse({ error: 'temporarily unavailable' }))
            .mockResolvedValueOnce(createOkResponse(photonResponse));
        const deps = { fetchFn: fetchFn as unknown as typeof fetch, userAgent };

        await expect(geocodingAutocomplete({ query: 'Belgrano' }, deps)).rejects.toBeInstanceOf(
            GeocodingUnavailableError
        );
        expect(await geocodingAutocomplete({ query: 'Belgrano' }, deps)).toHaveLength(1);
    });

    it('forward: a 200 that is not a list throws', async () => {
        const fetchFn = vi.fn().mockResolvedValue(createOkResponse({ error: 'busy' }));
        await expect(
            geocodingForward(
                { query: 'Av. Belgrano 123' },
                { fetchFn: fetchFn as unknown as typeof fetch, userAgent }
            )
        ).rejects.toBeInstanceOf(GeocodingUnavailableError);
    });

    it('reverse: an unknown error body throws, "Unable to geocode" is a no-match', async () => {
        const busy = vi.fn().mockResolvedValue(createOkResponse({ error: 'busy' }));
        await expect(
            geocodingReverse(
                { lat: -32.1, lng: -58.1 },
                { fetchFn: busy as unknown as typeof fetch, userAgent }
            )
        ).rejects.toBeInstanceOf(GeocodingUnavailableError);

        const sea = vi.fn().mockResolvedValue(createOkResponse({ error: 'Unable to geocode' }));
        const result = await geocodingReverse(
            { lat: -33.9, lng: -55.1 },
            { fetchFn: sea as unknown as typeof fetch, userAgent }
        );
        expect(result).toBeNull();
    });
});
