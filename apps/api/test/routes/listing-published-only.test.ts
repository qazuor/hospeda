/** TEST:V5:6 — public detail responses for published and hidden foreign listings. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_IMPORT_TIMEOUT_MS } from '../helpers/app-import-timeout';

const { addMedia } = vi.hoisted(() => ({ addMedia: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    addVenueMedia: addMedia
}));

import {
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode,
    VenueSchema,
    VerticalEnum
} from '@repo/schemas';
import { assertListingReadable, ServiceError, VenueService } from '@repo/service-core';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import type { AppBindings } from '../../src/types';

// The owner-media guard (HOS-2597) compares the URL's cloud segment against the
// validated env value, which the shared test setup leaves unset. Pin it before
// imports load so `validateApiEnv()` (setup beforeAll) validates it into `env`.
vi.hoisted(() => {
    process.env.HOSPEDA_CLOUDINARY_CLOUD_NAME = 'hospeda';
});

vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: {
                ownerId: '11111111-1111-4111-8111-111111111111',
                publicationStatus: PublicationStatusEnum.PUBLISHED
            },
            ownerId: '11111111-1111-4111-8111-111111111111'
        }),
        billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
        effectiveSet: async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical: VerticalEnum.VENUE,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                // The ports report the actor as the owner, so the "invented id" is
                // invented only at the service layer. Since HOS-2495 the venue
                // gallery write runs step 7, so the set must grant a photo cap for
                // the request to reach the service that answers 404. The real
                // pipeline answers 404 at step 4 before any limit decides
                // (addMedia.photo-limit.test.ts covers that ordering).
                entries: [
                    { key: 'edit_venue_info', value: 1, strategy: 'MAX' },
                    { key: 'max_photos_per_venue', value: 15, strategy: 'SUM' }
                ]
            })
    })
}));

const LISTING_ID = '33333333-3333-4333-8333-333333333333';
const MISSING_ID = '44444444-4444-4444-8444-444444444444';
const row = VenueSchema.parse({
    id: LISTING_ID,
    slug: 'test-listing',
    name: 'Test Listing',
    type: 'PARRILLA',
    summary: 'A test listing',
    description: 'A sufficiently detailed description for this listing.',
    ownerId: '22222222-2222-4222-8222-222222222222',
    destinationId: '55555555-5555-4555-8555-555555555555',
    publicationStatus: 'PUBLISHED',
    isPriceOnRequest: false,
    featuredByEntitlement: false,
    averageRating: 4.5,
    reviewsCount: 0,
    isFeatured: false,
    media: null,
    seo: null,
    socialNetworks: null,
    contactInfo: null,
    nameI18n: null,
    summaryI18n: null,
    descriptionI18n: null,
    richDescription: null,
    openingHours: null,
    deletedAt: null,
    deletedById: null,
    createdById: null,
    updatedById: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z')
});

describe('TEST:V5:6 published foreign venue writes', () => {
    it(
        'pairs PATCH and POST media refusals with an invented id',
        async () => {
            const { initApp } = await import('../../src/app.js');
            const app = initApp();
            vi.spyOn(VenueService.prototype, 'getById').mockResolvedValue({ data: row });
            const updateOwn = vi.spyOn(VenueService.prototype, 'updateOwn');
            updateOwn.mockResolvedValue({
                error: { code: ServiceErrorCode.NOT_FOUND, message: 'venue not found' }
            });
            addMedia.mockResolvedValue({
                error: { code: ServiceErrorCode.NOT_FOUND, message: 'venue not found' }
            });
            const headers = {
                'content-type': 'application/json',
                'user-agent': 'vitest',
                'x-mock-actor-id': '11111111-1111-4111-8111-111111111111',
                'x-mock-actor-role': 'USER',
                'x-mock-actor-permissions': JSON.stringify(['venue.editOwn'])
            };
            /**
             * Own-upload media URL for the id being probed (HOS-2597): the
             * owner media guard accepts only a URL inside that listing's
             * Cloudinary folder, so the probe body must name the PROBED id's
             * folder — the 404 pairing under test happens at the service
             * layer, past the guard.
             */
            const ownUploadUrlFor = (id: string) =>
                `https://res.cloudinary.com/hospeda/image/upload/v1712345678/hospeda/test/venues/${id}/gallery/photo.jpg`;
            for (const [method, suffix, bodyFor] of [
                ['PATCH', '', () => ({ name: 'Changed' })],
                ['POST', '/media', (id: string) => ({ url: ownUploadUrlFor(id) })]
            ] as const) {
                const send = async (id: string) => {
                    const response = await app.request(`/api/v1/protected/venues/${id}${suffix}`, {
                        method,
                        headers,
                        body: JSON.stringify(bodyFor(id))
                    });
                    const result: unknown = await response.json();
                    if (result && typeof result === 'object' && 'metadata' in result) {
                        const { metadata, ...rest } = result;
                        return {
                            status: response.status,
                            body: {
                                ...rest,
                                metadataKeys:
                                    metadata && typeof metadata === 'object'
                                        ? Object.keys(metadata).sort()
                                        : []
                            }
                        };
                    }
                    return { status: response.status, body: result };
                };
                const foreign = await send(LISTING_ID);
                const missing = await send(MISSING_ID);
                expect(foreign).toEqual(missing);
                expect(foreign.status).toBe(404);
            }
            expect(updateOwn).toHaveBeenCalled();
            expect(addMedia).toHaveBeenCalled();
        },
        APP_IMPORT_TIMEOUT_MS
    );
});

async function probe(app: Hono<AppBindings>, id: string) {
    const response = await app.request(`/${id}`);
    const body: unknown = await response.json();
    if (body && typeof body === 'object' && 'metadata' in body) {
        const { metadata, ...rest } = body;
        return {
            status: response.status,
            body: {
                ...rest,
                metadataKeys:
                    metadata && typeof metadata === 'object' ? Object.keys(metadata).sort() : []
            }
        };
    }
    return { status: response.status, body };
}

afterEach(() => vi.restoreAllMocks());

describe('TEST:V5:6 public venue detail', () => {
    it('shows only PUBLISHED and pairs every hidden state with an invented id', async () => {
        const { publicGetVenueByIdRoute } = await import(
            '../../src/routes/venue/public/getById.js'
        );
        const app = new Hono<AppBindings>();
        app.use((c, next) => {
            c.set('actor', {
                id: '11111111-1111-4111-8111-111111111111',
                roles: [RoleEnum.USER],
                permissions: []
            });
            return next();
        });
        app.route('/', publicGetVenueByIdRoute);
        let publicationStatus: PublicationStatusEnum | null = null;
        vi.spyOn(VenueService.prototype, 'getById').mockImplementation(async (actor, id) => {
            if (id === MISSING_ID) {
                return {
                    error: { code: ServiceErrorCode.NOT_FOUND, message: 'venue not found' }
                };
            }
            const entity = { ...row, publicationStatus };
            try {
                assertListingReadable({ actor, entity, entityName: VenueService.ENTITY_NAME });
            } catch (error) {
                if (error instanceof ServiceError) {
                    return { error: { code: error.code, message: error.message } };
                }
                throw error;
            }
            return { data: row };
        });
        const missing = await probe(app, MISSING_ID);
        expect(missing.status).toBe(404);
        for (const status of [
            PublicationStatusEnum.DRAFT,
            PublicationStatusEnum.UNPUBLISHED_BY_BILLING,
            PublicationStatusEnum.ARCHIVED,
            PublicationStatusEnum.MODERATED,
            PublicationStatusEnum.PURGED,
            null
        ]) {
            publicationStatus = status;
            expect(await probe(app, LISTING_ID)).toEqual(missing);
        }
        publicationStatus = PublicationStatusEnum.PUBLISHED;
        expect((await probe(app, LISTING_ID)).status).toBe(200);
    });
});
