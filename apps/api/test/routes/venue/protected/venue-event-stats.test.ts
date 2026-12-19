import { PublicationStatusEnum, type VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const { mockGetVenueEventStats, mockLoadFacts } = vi.hoisted(() => ({
    mockGetVenueEventStats: vi.fn(),
    mockLoadFacts: vi.fn()
}));
const OUTPUT = {
    window: '30d',
    items: [
        {
            eventId: '660e8400-e29b-41d4-a716-446655440000',
            title: 'Cena show',
            recurrence: 'once',
            date: '2026-12-20',
            weekday: null,
            isActive: true,
            isPast: false,
            metrics: {
                views: { total: 12, unique: 9 },
                ticketClicks: { total: 3, unique: 3 },
                notifyMe: null,
                guestList: null
            }
        }
    ]
};
let granted = true;

vi.mock('@repo/service-core', async (importActual) => ({
    ...(await importActual<typeof import('@repo/service-core')>()),
    getVenueEventStats: mockGetVenueEventStats,
    VenueService: vi.fn().mockImplementation(function () {
        return { model: {} };
    })
}));
vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: mockLoadFacts,
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: granted ? [{ key: 'venue_event_stats', value: 1, strategy: 'MAX' }] : []
            })
    })
}));
vi.mock('../../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const { protectedGetVenueEventStatsRoute } = await import(
    '../../../../src/routes/venue/protected/eventStats.js'
);
const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_OWNER_ID = '99999999-9999-4999-8999-999999999999';
const VENUE_ID = '22222222-2222-4222-8222-222222222222';

function buildApp(actorId = OWNER_ID): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((context, next) => {
        context.set('actor', { id: actorId, roles: [], permissions: [] } as never);
        return next();
    });
    app.route('/', protectedGetVenueEventStatsRoute);
    return app;
}

beforeEach(() => {
    vi.clearAllMocks();
    granted = true;
    mockLoadFacts.mockImplementation(async ({ listingId }: { listingId: string }) => ({
        facts:
            listingId === VENUE_ID
                ? { ownerId: OWNER_ID, publicationStatus: PublicationStatusEnum.PUBLISHED }
                : null,
        ownerId: listingId === VENUE_ID ? OWNER_ID : null
    }));
    mockGetVenueEventStats.mockResolvedValue({ data: OUTPUT });
});

describe('GET /{id}/events/stats (HOS-2265)', () => {
    it('returns the per-event stats for an authorized owner and honors the window', async () => {
        const response = await buildApp().request(`/${VENUE_ID}/events/stats?window=90d`);
        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual(OUTPUT);
        expect(mockGetVenueEventStats).toHaveBeenCalledWith(expect.objectContaining({}), {
            venueId: VENUE_ID,
            window: '90d'
        });
    });

    it.each(['7d', '30d', '90d'])('accepts the %s window', async (window) => {
        const response = await buildApp().request(`/${VENUE_ID}/events/stats?window=${window}`);
        expect(response.status).toBe(200);
        expect(mockGetVenueEventStats).toHaveBeenCalledWith(expect.objectContaining({}), {
            venueId: VENUE_ID,
            window
        });
    });

    it('rejects an owner without venue_event_stats with 403 ENTITLEMENT_REQUIRED', async () => {
        granted = false;
        const response = await buildApp().request(`/${VENUE_ID}/events/stats`);
        expect(response.status).toBe(403);
        expect((await response.json()).error).toMatchObject({
            code: 'ENTITLEMENT_REQUIRED',
            details: { entitlementKey: 'venue_event_stats' }
        });
        expect(mockGetVenueEventStats).not.toHaveBeenCalled();
    });

    it('returns the same 404 for a foreign and a missing venue', async () => {
        const foreign = await buildApp(OTHER_OWNER_ID).request(`/${VENUE_ID}/events/stats`);
        mockLoadFacts.mockResolvedValue({ facts: null, ownerId: null });
        const missing = await buildApp().request(`/${VENUE_ID}/events/stats`);
        expect(foreign.status).toBe(404);
        expect(missing.status).toBe(404);
        expect((await foreign.json()).error).toEqual((await missing.json()).error);
        expect(mockGetVenueEventStats).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR for a bad window and an invalid id, never INTERNAL_ERROR', async () => {
        const badWindow = await buildApp().request(`/${VENUE_ID}/events/stats?window=1y`);
        const invalidId = await buildApp().request('/bad-id/events/stats');
        expect(badWindow.status).toBe(400);
        expect((await badWindow.json()).error.code).toBe('VALIDATION_ERROR');
        expect(invalidId.status).toBe(400);
        expect((await invalidId.json()).error.code).toBe('VALIDATION_ERROR');
        expect(mockGetVenueEventStats).not.toHaveBeenCalled();
    });
});
