/**
 * @file list-featured-first.test.ts
 * @description HOS-2279 AC-2: the public venue listing puts featured venues ahead
 * of non-featured ones, and the client cannot opt out.
 *
 * Two real layers run here. The route is exercised over HTTP and must force
 * `featuredFirst: true` into the search whatever the query says. The ordering
 * clause itself (`featured_by_entitlement desc` before the requested sort) is
 * asserted by `packages/db/test/models/base.model.featured-first.test.ts`; this
 * test also checks the order the route preserves and the `isFeatured` it serializes.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { search } = vi.hoisted(() => ({ search: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        VenueService: vi.fn().mockImplementation(function () {
            return { search: (...args: unknown[]) => search(...args), model: {} };
        })
    };
});

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        ownerPromotionModel: { findVenueIdsWithActivePromo: vi.fn(async () => new Map()) }
    };
});

// The projection (section gating) is not under test: it must keep the order, which identity does.
vi.mock('../../../../src/utils/public-listing-projector', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, projectPublicListings: vi.fn(async ({ listings }) => listings) };
});

import { initApp } from '../../../../src/app';
import type { AppOpenAPI } from '../../../../src/types';
import { validateApiEnv } from '../../../../src/utils/env';

const HEADERS = { 'user-agent': 'vitest', accept: 'application/json' };

function row(id: string, featuredByEntitlement: boolean): Record<string, unknown> {
    return {
        id,
        ownerId: 'eeeeeeee-0000-4000-8000-000000002279',
        slug: `venue-${id}`,
        name: `Venue ${id}`,
        type: 'BOLICHE',
        businessLines: ['nightlife'],
        summary: 'A test venue.',
        description: 'A detailed test description for this venue listing.',
        destinationId: 'dddddddd-0000-4000-8000-000000002279',
        publicationStatus: 'PUBLISHED',
        averageRating: 4.5,
        reviewsCount: 0,
        isFeatured: false,
        featuredByEntitlement,
        media: null,
        seo: null,
        socialNetworks: null,
        nameI18n: null,
        summaryI18n: null,
        descriptionI18n: null,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        createdById: null,
        updatedById: null
    };
}

let app: AppOpenAPI;

beforeEach(async () => {
    vi.clearAllMocks();
    validateApiEnv();
    app = await initApp();
});

describe('GET /public/venues: featured venues first (HOS-2279 AC-2)', () => {
    it.each([
        '',
        '?featuredFirst=false',
        '?sortBy=name&sortOrder=asc&featuredFirst=false'
    ])('forces featuredFirst:true into the search for %s', async (query) => {
        search.mockResolvedValue({ data: { items: [], total: 0 } });

        const res = await app.request(`/api/v1/public/venues${query}`, { headers: HEADERS });

        expect(res.status).toBe(200);
        expect(search).toHaveBeenCalledTimes(1);
        expect(search.mock.calls[0]?.[1]).toMatchObject({ featuredFirst: true });
    });

    it('keeps the featured-first order the service returns and marks isFeatured per venue', async () => {
        search.mockResolvedValue({
            data: {
                items: [
                    row('aaaaaaaa-0000-4000-8000-000000000001', true),
                    row('aaaaaaaa-0000-4000-8000-000000000002', false)
                ],
                total: 2
            }
        });

        const res = await app.request('/api/v1/public/venues', { headers: HEADERS });
        const body = (await res.json()) as {
            data: { items: Array<{ id: string; isFeatured: boolean }> };
        };

        expect(res.status, JSON.stringify(body)).toBe(200);
        expect(body.data.items.map((i) => i.isFeatured)).toEqual([true, false]);
    });
});
