import { PublicationStatusEnum, type VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types.js';

const { mockGetEngagement, mockLoadFacts } = vi.hoisted(() => ({
    mockGetEngagement: vi.fn(),
    mockLoadFacts: vi.fn()
}));
let granted = true;

vi.mock('@repo/service-core', async (importActual) => ({
    ...(await importActual<typeof import('@repo/service-core')>()),
    ListingEngagementService: vi.fn().mockImplementation(function () {
        return { getForOwner: mockGetEngagement };
    })
}));
vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: mockLoadFacts,
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: granted ? [{ key: 'view_advanced_stats', value: 1, strategy: 'MAX' }] : []
            })
    })
}));
vi.mock('../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const { protectedAccommodationEngagementStatsRoute } = await import(
    '../../../src/routes/accommodation/protected/engagementStats.js'
);
const { protectedExperienceEngagementStatsRoute } = await import(
    '../../../src/routes/experience/protected/engagementStats.js'
);
const { protectedVenueEngagementRoute } = await import(
    '../../../src/routes/venue/protected/engagement.js'
);
const { createErrorHandler } = await import('../../../src/middlewares/response.js');

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_OWNER_ID = '99999999-9999-4999-8999-999999999999';
const LISTING_ID = '22222222-2222-4222-8222-222222222222';
const ENGAGEMENT = {
    window: '7d',
    clicks: { measuredSince: null, total: 3, byKind: {}, daily: [] },
    favorites: { measuredSince: null, activeSaves: 1, periodSaves: 1, daily: [] }
};

function buildApp(input: { readonly router: Hono<AppBindings>; readonly actorId?: string }) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((context, next) => {
        context.set('actor', {
            id: input.actorId ?? OWNER_ID,
            roles: [],
            permissions: []
        } as never);
        return next();
    });
    app.route('/', input.router);
    return app;
}

beforeEach(() => {
    vi.clearAllMocks();
    granted = true;
    mockGetEngagement.mockResolvedValue(ENGAGEMENT);
    mockLoadFacts.mockImplementation(async ({ listingId }: { listingId: string }) => ({
        facts:
            listingId === LISTING_ID
                ? { ownerId: OWNER_ID, publicationStatus: PublicationStatusEnum.PUBLISHED }
                : null,
        ownerId: listingId === LISTING_ID ? OWNER_ID : null
    }));
});

describe.each([
    ['accommodation', protectedAccommodationEngagementStatsRoute, 'stats'],
    ['experience', protectedExperienceEngagementStatsRoute, 'stats'],
    // The venue keeps `/{id}/stats` for its legacy fields; the shared reader lives here.
    ['venue', protectedVenueEngagementRoute, 'engagement']
])('GET /{id}/%s reader route (HOS-2187)', (vertical, router, leaf) => {
    it('returns the engagement of the selected window for the owner', async () => {
        const response = await buildApp({ router }).request(`/${LISTING_ID}/${leaf}?window=7d`);

        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({ window: '7d', engagement: ENGAGEMENT });
        expect(mockGetEngagement).toHaveBeenCalledWith({
            ownerUserId: OWNER_ID,
            vertical,
            listingId: LISTING_ID,
            window: '7d'
        });
    });

    it('defaults to 30d and accepts the 1d window', async () => {
        await buildApp({ router }).request(`/${LISTING_ID}/${leaf}`);
        await buildApp({ router }).request(`/${LISTING_ID}/${leaf}?window=1d`);

        expect(mockGetEngagement.mock.calls.map(([call]) => call.window)).toEqual(['30d', '1d']);
    });

    it('rejects an owner without view_advanced_stats and never reads the metrics', async () => {
        granted = false;

        const response = await buildApp({ router }).request(`/${LISTING_ID}/${leaf}`);

        expect(response.status).toBe(403);
        expect((await response.json()).error).toMatchObject({
            code: 'ENTITLEMENT_REQUIRED',
            details: { entitlementKey: 'view_advanced_stats' }
        });
        expect(mockGetEngagement).not.toHaveBeenCalled();
    });

    it('answers the same 404 for a foreign and a missing listing, 400 for a bad id or window', async () => {
        const foreign = await buildApp({ router, actorId: OTHER_OWNER_ID }).request(
            `/${LISTING_ID}/${leaf}`
        );
        mockLoadFacts.mockResolvedValue({ facts: null, ownerId: null });
        const missing = await buildApp({ router }).request(`/${LISTING_ID}/${leaf}`);
        const badId = await buildApp({ router }).request(`/bad-id/${leaf}`);
        const badWindow = await buildApp({ router }).request(`/${LISTING_ID}/${leaf}?window=365d`);

        expect(foreign.status).toBe(404);
        expect(missing.status).toBe(404);
        expect((await foreign.json()).error).toEqual((await missing.json()).error);
        expect(badId.status).toBe(400);
        expect(badWindow.status).toBe(400);
        expect(mockGetEngagement).not.toHaveBeenCalled();
    });
});
