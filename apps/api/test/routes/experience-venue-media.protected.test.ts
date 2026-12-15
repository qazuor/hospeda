/**
 * Protected-tier error mapping of the experience and venue media routes
 * (HOS-372, HOS-2969), table-driven over `{ experience, venue }`.
 *
 * Split out of `experience-venue-media.test.ts` (500-line limit). Only the
 * standalone `@repo/service-core` media helpers are replaced; the listing-access
 * ports are not needed because these cases stop at the auth gate or map a
 * service error.
 *
 * @module test/routes/experience-venue-media.protected
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    baseUrl,
    buildVerticals,
    JSON_CT,
    MEDIA_ID_1,
    OWNER_ACTOR_ID,
    ownerHeaders,
    PHOTO,
    USER_AGENT
} from './helpers/experience-venue-media.fixtures';

const { mocks } = vi.hoisted(() => {
    const helperSet = () => ({
        add: vi.fn(),
        remove: vi.fn(),
        get: vi.fn(),
        reorder: vi.fn(),
        setFeatured: vi.fn()
    });
    return { mocks: { experience: helperSet(), venue: helperSet() } };
});

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        addExperienceMedia: mocks.experience.add,
        removeExperienceMedia: mocks.experience.remove,
        getExperienceMedia: mocks.experience.get,
        reorderExperienceMedia: mocks.experience.reorder,
        setFeaturedExperienceMedia: mocks.experience.setFeatured,
        addVenueMedia: mocks.venue.add,
        removeVenueMedia: mocks.venue.remove,
        getVenueMedia: mocks.venue.get,
        reorderVenueMedia: mocks.venue.reorder,
        setFeaturedVenueMedia: mocks.venue.setFeatured
    };
});

import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';

const VERTICALS = buildVerticals(mocks);

describe('Experience and venue media routes, protected tier errors', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    // ── Protected tier only ───────────────────────────────────────────────────
    //
    // NOT an authorization test for the owner. Authorization lives in
    // `check{Experience,Venue}CanEditMedia` (`*_EDIT_OWN` / `*_EDIT_ALL`) inside the
    // standalone service function, which is mocked module-wide here, so nothing in this
    // file can prove an authenticated non-owner is refused. These cases assert that a guest
    // is stopped before the service, and that a FORBIDDEN coming back from the service
    // becomes a 4xx instead of a 500. The real gate is covered without mocks in
    // `packages/service-core/test/services/{experience,venue}/{experience,venue}.media.test.ts`.

    describe.each(VERTICALS)('protected $vertical: guest and service error mapping', (row) => {
        const BASE = baseUrl({ tier: 'protected', segment: row.segment });

        beforeEach(() => {
            vi.clearAllMocks();
        });

        it('POST /media answers 401 to a guest without reaching the service', async () => {
            const res = await app.request(BASE, {
                method: 'POST',
                headers: { ...USER_AGENT, ...JSON_CT },
                body: PHOTO
            });
            expect(res.status).toBe(401);
            expect(row.helpers.add).not.toHaveBeenCalled();
        });

        it('GET /media answers 401 to a guest without reaching the service (HOS-2969)', async () => {
            const res = await app.request(BASE, { method: 'GET', headers: USER_AGENT });
            expect(res.status).toBe(401);
            expect(row.helpers.get).not.toHaveBeenCalled();
        });

        it('GET /media answers a uniform 403 to an actor without edit permission, before any lookup (HOS-2969)', async () => {
            const noPermission = {
                ...USER_AGENT,
                'x-mock-actor-id': OWNER_ACTOR_ID,
                'x-mock-actor-role': 'USER',
                'x-mock-actor-permissions': JSON.stringify([])
            };
            // Whatever the service would say about the listing (found or missing) must
            // not be observable: the gate answers first, so the service is never reached.
            row.helpers.get.mockResolvedValue({
                data: undefined,
                error: { code: 'NOT_FOUND', message: 'listing not found' }
            });

            const res = await app.request(BASE, { method: 'GET', headers: noPermission });
            expect(res.status).toBe(403);
            expect(row.helpers.get).not.toHaveBeenCalled();
        });

        it('GET /media maps a service NOT_FOUND to 404, the same answer for a foreign and a missing listing (HOS-2969)', async () => {
            row.helpers.get.mockResolvedValue({
                data: undefined,
                error: { code: 'NOT_FOUND', message: 'listing not found' }
            });

            const res = await app.request(BASE, { method: 'GET', headers: ownerHeaders(row) });
            expect(res.status).toBe(404);
            const body = await res.json();
            expect(body.error.code).toBe('NOT_FOUND');
        });

        it('GET /media maps a service FORBIDDEN to 403 for an authenticated actor', async () => {
            row.helpers.get.mockResolvedValue({
                data: undefined,
                error: { code: 'FORBIDDEN', message: 'Permission denied' }
            });

            const res = await app.request(BASE, { method: 'GET', headers: ownerHeaders(row) });
            expect(res.status).toBe(403);
            const body = await res.json();
            expect(body.error.code).toBe('FORBIDDEN');
        });

        it('DELETE /media/:mediaId answers 401 to a guest without reaching the service', async () => {
            const res = await app.request(`${BASE}/${MEDIA_ID_1}`, {
                method: 'DELETE',
                headers: USER_AGENT
            });
            expect(res.status).toBe(401);
            expect(row.helpers.remove).not.toHaveBeenCalled();
        });
    });
});
