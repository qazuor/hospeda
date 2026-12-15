/**
 * @file list-price-filter.test.ts
 * @description Controlled happy path of the price filter on
 * `GET /api/v1/public/experiences` (HOS-3052): the route must answer 200 and
 * hand the three price params to the service as typed values (centavos).
 * The service itself is stubbed; list and count conditions are covered by
 * `packages/service-core/test/services/experience/experience.public-search.test.ts`.
 */
import { ExperienceService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const HEADERS = { 'user-agent': 'vitest', accept: 'application/json' };

describe('GET /api/v1/public/experiences price filter reaches the service', () => {
    let app: AppOpenAPI;
    beforeAll(() => {
        app = initApp();
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    function stubSearch() {
        return vi
            .spyOn(ExperienceService.prototype, 'search')
            .mockResolvedValue({ data: { items: [], total: 0 } } as never);
    }

    it('answers 200 and forwards minPrice, maxPrice and includeNoPrice', async () => {
        const search = stubSearch();

        const res = await app.request(
            '/api/v1/public/experiences?minPrice=100000&maxPrice=900000&includeNoPrice=false',
            { headers: HEADERS }
        );

        expect(res.status).toBe(200);
        expect(search).toHaveBeenCalledTimes(1);
        expect(search.mock.calls[0]?.[1]).toMatchObject({
            minPrice: 100000,
            maxPrice: 900000,
            includeNoPrice: false
        });
    });

    it('forwards no price params when none are requested', async () => {
        const search = stubSearch();

        const res = await app.request('/api/v1/public/experiences', { headers: HEADERS });

        expect(res.status).toBe(200);
        const args = search.mock.calls[0]?.[1] as Record<string, unknown>;
        expect(args.minPrice).toBeUndefined();
        expect(args.maxPrice).toBeUndefined();
        expect(args.includeNoPrice).toBeUndefined();
    });

    it('does not reach the service for an inverted range', async () => {
        const search = stubSearch();

        const res = await app.request('/api/v1/public/experiences?minPrice=9&maxPrice=1', {
            headers: HEADERS
        });

        expect(res.status).toBe(400);
        expect(search).not.toHaveBeenCalled();
    });
});
