/**
 * Geocoding routes when the provider cannot answer (HOS-2203).
 *
 * Every geocoding route, protected and admin, used to turn a provider failure
 * into an empty result, so the address search said nothing at all and a
 * failure looked exactly like "no match". A failure now answers 503
 * `SERVICE_UNAVAILABLE` with reason `GEOCODING_PROVIDER_UNAVAILABLE`, while a
 * real "no match" still answers 200 with an empty result.
 */

import { __resetGeocodingCacheForTests } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import { actorHeaders } from '../conversations/conversation-route-fixtures.js';

const hostHeaders = actorHeaders({ role: 'HOST', permissions: [] });
const adminHeaders = actorHeaders({
    role: 'ADMIN',
    permissions: ['access.panelAdmin', 'accommodation.location.edit']
});

const ROUTES = [
    { path: '/api/v1/protected/geocoding/autocomplete?q=Urquiza%20600', headers: hostHeaders },
    { path: '/api/v1/protected/geocoding/reverse?lat=-32.48&lng=-58.23', headers: hostHeaders },
    { path: '/api/v1/admin/geocoding/autocomplete?q=Urquiza%20600', headers: adminHeaders },
    { path: '/api/v1/admin/geocoding/forward?q=Urquiza%20600', headers: adminHeaders },
    { path: '/api/v1/admin/geocoding/reverse?lat=-32.48&lng=-58.23', headers: adminHeaders }
] as const;

describe('geocoding routes when the provider is unavailable', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        __resetGeocodingCacheForTests();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it.each(ROUTES)('$path answers 503 with the geocoding reason', async ({ path, headers }) => {
        // Arrange
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 502 })));

        // Act
        const res = await app.request(path, { method: 'GET', headers });

        // Assert
        expect(res.status).toBe(503);
        const body = await res.json();
        expect(body.error.code).toBe('SERVICE_UNAVAILABLE');
        expect(body.error.reason).toBe('GEOCODING_PROVIDER_UNAVAILABLE');
    });

    it('still answers 200 with no suggestions when the provider finds nothing', async () => {
        // Arrange
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(Response.json({ features: [] }, { status: 200 }))
        );

        // Act
        const res = await app.request(ROUTES[0].path, { method: 'GET', headers: hostHeaders });

        // Assert
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.suggestions).toEqual([]);
    });
});
