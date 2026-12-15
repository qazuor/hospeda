import { ServiceErrorCode } from '@repo/schemas';
import { ExperienceService, ServiceError, VenueService } from '@repo/service-core';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cacheMiddleware, clearCache } from '../../src/middlewares/cache';
import type { AppBindings } from '../../src/types';
import { createGuestActor } from '../../src/utils/actor';

const mocks = vi.hoisted(() => ({ similar: vi.fn(), nearby: vi.fn(), top: vi.fn() }));

vi.mock('../../src/utils/env', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/utils/env')>();
    return {
        ...actual,
        get env() {
            return actual.env;
        },
        getCacheConfig: () => ({ enabled: true, maxAge: 60 })
    };
});

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    ListingDiscoveryService: class {
        getSimilar = mocks.similar;
        getNearbyPois = mocks.nearby;
        getTopRatedByDestination = mocks.top;
    }
}));

const id = 'aaaaaaaa-0000-4000-8000-000000003043';

describe.each([
    ['venues', 'venue'],
    ['experiences', 'experience']
] as const)('public %s discovery', (collection, vertical) => {
    async function buildApp() {
        const path = `/api/v1/public/${collection}`;
        const app = new Hono<AppBindings>();
        app.use('*', cacheMiddleware());
        app.use('*', async (c, next) => {
            c.set('actor', createGuestActor());
            await next();
        });
        if (vertical === 'venue') {
            const { publicVenueRoutes } = await import('../../src/routes/venue/public');
            app.route(path, publicVenueRoutes);
        } else {
            const { publicExperienceRoutes } = await import('../../src/routes/experience/public');
            app.route(path, publicExperienceRoutes);
        }
        return { app, path };
    }

    beforeEach(() => {
        clearCache();
        vi.resetAllMocks();
        mocks.similar.mockResolvedValue([]);
        mocks.nearby.mockResolvedValue([]);
        mocks.top.mockResolvedValue([]);
    });
    afterEach(() => vi.restoreAllMocks());

    it('returns a similar array and caches per query string', async () => {
        const { app, path } = await buildApp();
        const url = `${path}/${id}/similar?limit=2`;

        const first = await app.request(url);
        await app.request(url);
        await app.request(`${path}/${id}/similar?limit=3`);

        expect(first.status, await first.clone().text()).toBe(200);
        expect(await first.json()).toMatchObject({ success: true, data: [] });
        expect(mocks.similar.mock.calls).toEqual([
            [{ vertical, params: { id, limit: 2 } }],
            [{ vertical, params: { id, limit: 3 } }]
        ]);
    });

    it('returns NOT_FOUND for an unknown similar source UUID', async () => {
        const { app, path } = await buildApp();
        mocks.similar.mockRejectedValue(
            new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found')
        );

        const response = await app.request(`${path}/${id}/similar`);

        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({
            success: false,
            error: { code: 'NOT_FOUND' }
        });
    });

    it('keeps a missing nearby slug empty', async () => {
        const { app, path } = await buildApp();

        const response = await app.request(`${path}/unknown-slug/nearby-pois?radius=2`);

        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ success: true, data: { items: [] } });
        expect(mocks.nearby).toHaveBeenCalledWith(
            expect.objectContaining({
                vertical,
                params: expect.objectContaining({ slug: 'unknown-slug', radius: 2 })
            })
        );
    });

    it('returns NOT_FOUND for an unknown slug on the canonical lookup', async () => {
        const prototype =
            vertical === 'venue' ? VenueService.prototype : ExperienceService.prototype;
        vi.spyOn(prototype, 'getBySlug').mockResolvedValue({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'Listing not found' }
        });
        const { app, path } = await buildApp();

        const response = await app.request(`${path}/slug/unknown-slug`);

        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({
            success: false,
            error: { code: 'NOT_FOUND' }
        });
    });

    it('preserves the empty top-rated envelope with a positive page capacity', async () => {
        const { app, path } = await buildApp();

        const response = await app.request(`${path}/destination/${id}/top-rated`);

        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
            success: true,
            data: {
                data: [],
                pagination: { page: 1, pageSize: 10, total: 0, totalPages: 0 }
            }
        });
        expect(mocks.top).toHaveBeenCalledWith({
            vertical,
            params: { destinationId: id, pageSize: 10 }
        });
    });

    it.each([
        `${id}/similar?limit=13`,
        'unknown-slug/nearby-pois?radius=0',
        'destination/invalid/top-rated'
    ])('rejects invalid input %s', async (subpath) => {
        const { app, path } = await buildApp();

        const response = await app.request(`${path}/${subpath}`);

        expect(response.status).toBe(400);
        expect(mocks.similar).not.toHaveBeenCalled();
        expect(mocks.nearby).not.toHaveBeenCalled();
        expect(mocks.top).not.toHaveBeenCalled();
    });
});
