/**
 * HOS-2705: the child promotion answers 404 BEFORE the commercial gate (error contract
 * order), on the venue edit routes. Same setup as `promotions.test.ts`.
 */
import { PermissionEnum, PublicationStatusEnum, type VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const VENUE_ID = '22222222-2222-4222-8222-222222222222';
const PROMOTION_ID = '33333333-3333-4333-8333-333333333333';

const mocks = vi.hoisted(() => ({
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    softDelete: vi.fn(),
    countActiveForVenueOwner: vi.fn(),
    findOneOfVenue: vi.fn()
}));
/** What every venue plan grants: the key the EDIT operation itself needs. */
const BASE_KEYS = ['edit_venue_info'];
let keys: string[] = [...BASE_KEYS, 'create_promotions'];
let maxActive = 5;
let venueOwnerId = OWNER_ID;

vi.mock('@repo/service-core', async (importActual) => {
    const actual = await importActual<typeof import('@repo/service-core')>();
    return {
        ...actual,
        VenuePromotionService: class {
            list = mocks.list;
            create = mocks.create;
            update = mocks.update;
            softDelete = mocks.softDelete;
        }
    };
});

vi.mock('@repo/db', async (importActual) => {
    const actual = await importActual<typeof import('@repo/db')>();
    return {
        ...actual,
        ownerPromotionModel: {
            countActiveForVenueOwner: mocks.countActiveForVenueOwner,
            findOneOfVenue: mocks.findOneOfVenue
        }
    };
});

vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: {
                ownerId: venueOwnerId,
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                businessLines: ['food']
            },
            ownerId: venueOwnerId
        }),
        billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [
                    ...keys.map((key) => ({ key, value: 1, strategy: 'MAX' as const })),
                    { key: 'max_active_promotions', value: maxActive, strategy: 'MAX' as const }
                ]
            })
    })
}));

vi.mock('../../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const { protectedListVenuePromotionsRoute } = await import(
    '../../../../src/routes/venue/protected/listPromotions.js'
);
const { protectedCreateVenuePromotionRoute } = await import(
    '../../../../src/routes/venue/protected/createPromotion.js'
);
const { protectedPutVenuePromotionRoute } = await import(
    '../../../../src/routes/venue/protected/putPromotion.js'
);
const { protectedPatchVenuePromotionRoute } = await import(
    '../../../../src/routes/venue/protected/patchPromotion.js'
);
const { protectedDeleteVenuePromotionRoute } = await import(
    '../../../../src/routes/venue/protected/deletePromotion.js'
);
const { createErrorHandler } = await import('../../../../src/middlewares/response.js');

/** The six own-scoped permissions a `VENUE_OWNER` holds (HOS-2270). */
const VENUE_OWNER_PERMISSIONS = [
    PermissionEnum.OWNER_PROMOTION_CREATE,
    PermissionEnum.OWNER_PROMOTION_VIEW_OWN,
    PermissionEnum.OWNER_PROMOTION_UPDATE_OWN,
    PermissionEnum.OWNER_PROMOTION_SOFT_DELETE_OWN,
    PermissionEnum.OWNER_PROMOTION_RESTORE_OWN,
    PermissionEnum.OWNER_PROMOTION_UPDATE_VISIBILITY_OWN
];

function buildApp(args: { actorId?: string; permissions?: readonly PermissionEnum[] } = {}) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((context, next) => {
        context.set('actor', {
            id: args.actorId ?? OWNER_ID,
            roles: [],
            permissions: args.permissions ?? VENUE_OWNER_PERMISSIONS
        } as never);
        return next();
    });
    for (const route of [
        protectedListVenuePromotionsRoute,
        protectedCreateVenuePromotionRoute,
        protectedPutVenuePromotionRoute,
        protectedPatchVenuePromotionRoute,
        protectedDeleteVenuePromotionRoute
    ]) {
        app.route('/', route);
    }
    return app;
}

const json = { 'content-type': 'application/json' };
const patch = (app: ReturnType<typeof buildApp>, body: unknown) =>
    app.request(`/${VENUE_ID}/promotions/${PROMOTION_ID}`, {
        method: 'PATCH',
        headers: json,
        body: JSON.stringify(body)
    });
const put = (app: ReturnType<typeof buildApp>, body: unknown) =>
    app.request(`/${VENUE_ID}/promotions/${PROMOTION_ID}`, {
        method: 'PUT',
        headers: json,
        body: JSON.stringify(body)
    });

beforeEach(() => {
    vi.clearAllMocks();
    keys = [...BASE_KEYS, 'create_promotions'];
    maxActive = 5;
    venueOwnerId = OWNER_ID;
    mocks.update.mockResolvedValue({ data: { id: PROMOTION_ID } });
    mocks.countActiveForVenueOwner.mockResolvedValue(2);
    mocks.findOneOfVenue.mockResolvedValue({
        id: PROMOTION_ID,
        entityType: 'venue',
        lifecycleState: 'ACTIVE',
        validUntil: null
    });
});

describe('error contract order: the child promotion 404s before the commercial gate', () => {
    it('a missing or foreign promotion answers 404, not 403, even without create_promotions', async () => {
        // Arrange: a downgraded owner and a promotion that does not hang from this venue.
        keys = [...BASE_KEYS];
        mocks.findOneOfVenue.mockResolvedValue(null);
        const app = buildApp();

        // Act
        const responses = await Promise.all([
            put(app, { title: 'x' }),
            patch(app, { title: 'x' }),
            patch(app, { lifecycleState: 'ACTIVE' })
        ]);

        // Assert
        for (const response of responses) {
            expect(response.status).toBe(404);
        }
        expect(mocks.update).not.toHaveBeenCalled();
    });

    it('an own promotion of a downgraded owner still answers the commercial 403', async () => {
        keys = [...BASE_KEYS];

        const response = await put(buildApp(), { title: 'x' });

        expect(response.status).toBe(403);
        expect((await response.json()).error.code).toBe('ENTITLEMENT_REQUIRED');
    });
});
