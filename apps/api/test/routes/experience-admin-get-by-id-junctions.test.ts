/**
 * HOS-3889 -- GET /api/v1/admin/experiences/:id carries the linked amenities and
 * features. The admin form replaces the whole set on save, so a detail without
 * them would make it delete what it never showed.
 *
 * The real `stripWithSchema` runs, so an id list missing from `ExperienceAdminSchema`
 * fails here too.
 */
import { PermissionEnum } from '@repo/schemas';
import { ExperienceService } from '@repo/service-core';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../src/types.js';

vi.mock('../../src/utils/actor.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/utils/actor.js')>()),
    getActorFromContext: () => ({
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        roles: ['ADMIN'],
        permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.EXPERIENCE_VIEW_ALL]
    })
}));

import { adminGetExperienceByIdRoute } from '../../src/routes/experience/admin/getById.js';

const LISTING_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const AMENITY_IDS = [
    '44444444-4444-4444-8444-444444444441',
    '44444444-4444-4444-8444-444444444442'
];
const FEATURE_IDS = ['55555555-5555-4555-8555-555555555555'];

const LISTING = {
    id: LISTING_ID,
    slug: 'ficha-de-prueba',
    name: 'Ficha de prueba',
    type: 'TOUR_GUIDE',
    priceFrom: 1000,
    priceUnit: 'per_person',
    summary: 'Una ficha de prueba.',
    description: 'Descripción detallada de la ficha de prueba, con el largo necesario.',
    ownerId: '11111111-1111-4111-a111-111111111111',
    destinationId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    publicationStatus: 'PUBLISHED',
    averageRating: 4.5,
    reviewsCount: 0,
    isPriceOnRequest: false,
    isFeatured: false,
    featuredByEntitlement: false,
    isVerified: false,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    createdById: null,
    updatedById: null,
    deletedAt: null,
    deletedById: null
};

describe('GET /:id admin experience detail: amenities and features (HOS-3889)', () => {
    const getById = vi.spyOn(ExperienceService.prototype, 'getById');
    const loadJunctionIds = vi.spyOn(ExperienceService.prototype, 'loadJunctionIds');
    let app: Hono<AppBindings>;

    beforeEach(() => {
        loadJunctionIds.mockResolvedValue({
            amenityIds: AMENITY_IDS,
            featureIds: FEATURE_IDS,
            amenityAttributes: []
        });
        vi.spyOn(ExperienceService.prototype, 'loadAdditionalDestinations').mockResolvedValue([]);
        app = new Hono<AppBindings>({ strict: false });
        app.route('/', adminGetExperienceByIdRoute);
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    it('returns every linked amenity and feature id', async () => {
        getById.mockResolvedValue({ data: LISTING } as never);

        const response = await app.request(`/${LISTING_ID}`);
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(loadJunctionIds).toHaveBeenCalledWith(LISTING_ID);
        expect(body.data).toMatchObject({
            id: LISTING_ID,
            amenityIds: AMENITY_IDS,
            featureIds: FEATURE_IDS,
            additionalDestinations: []
        });
    });

    it('answers null without reading the links when there is no listing', async () => {
        getById.mockResolvedValue({ data: null } as never);

        const response = await app.request(`/${LISTING_ID}`);
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(body.data).toBeNull();
        expect(loadJunctionIds).not.toHaveBeenCalled();
    });
});
