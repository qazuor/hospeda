/**
 * HOS-2187 AC-4: the owner panel route and the MCP `get_listing_stats` tool report the
 * SAME engagement numbers for the same window.
 *
 * Nothing is canned at the service level: the real `ListingEngagementService` runs for
 * both entry points (aggregation, per-vertical channel filtering, unmeasured-window
 * rules), and only the database models underneath are stubbed. If either entry point
 * ever grows its own arithmetic, this test stops agreeing.
 */

import {
    AccommodationModel,
    EntityFavoriteActivityModel,
    EntityInteractionModel,
    UserBookmarkModel,
    VenueModel
} from '@repo/db';
import { EntityInteractionKindEnum, PublicationStatusEnum, type VerticalEnum } from '@repo/schemas';
import {
    AccommodationService,
    type Actor,
    entityViewService,
    VenueService
} from '@repo/service-core';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const { latestReviews, mockLoadFacts } = vi.hoisted(() => ({
    latestReviews: vi.fn(),
    mockLoadFacts: vi.fn()
}));

// The suite-wide `@repo/db` mock replaces the model classes; this test needs the REAL classes
// so their prototypes can be stubbed while the service on top stays real.
vi.mock('@repo/db', async (importActual) => await importActual<typeof import('@repo/db')>());
vi.mock('../../../../src/utils/listing-access/user-gate', () => ({
    enforceUserGate: vi.fn(async () => undefined),
    readEffectiveKeys: vi.fn(async () => ({ view_advanced_stats: true, view_basic_stats: true }))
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
                entries: [{ key: 'view_advanced_stats', value: 1, strategy: 'MAX' }]
            })
    })
}));
vi.mock('../../../../src/mcp/tools/listing/listing-stats-readers', () => ({
    readLatestListingReviews: latestReviews
}));
vi.mock('../../../../src/mcp/tools/listing/get-listing-stats.accommodation', () => ({
    readAccommodationStatsExtras: vi.fn(async () => ({ extras: {} }))
}));
vi.mock('../../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

import { getListingStatsTool } from '../../../../src/mcp/tools/listing/get-listing-stats';
import { runTool } from '../../../../src/mcp/tools/run-tool';

const { protectedAccommodationEngagementStatsRoute } = await import(
    '../../../../src/routes/accommodation/protected/engagementStats.js'
);
const { protectedVenueEngagementRoute } = await import(
    '../../../../src/routes/venue/protected/engagement.js'
);
const { createErrorHandler } = await import('../../../../src/middlewares/response.js');

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const LISTING_ID = '22222222-2222-4222-8222-222222222222';

const actor = {
    id: OWNER_ID,
    roles: ['HOST'],
    permissions: [],
    emailVerified: true
} as unknown as Actor;

describe('panel route and MCP get_listing_stats agree (HOS-2187, AC-4)', () => {
    beforeEach(() => {
        vi.setSystemTime(new Date('2026-12-06T15:00:00.000Z'));
        latestReviews.mockResolvedValue([]);
        mockLoadFacts.mockResolvedValue({
            facts: { ownerId: OWNER_ID, publicationStatus: PublicationStatusEnum.PUBLISHED },
            ownerId: OWNER_ID
        });
        vi.spyOn(AccommodationModel.prototype, 'findIdsByOwnerId').mockResolvedValue([LISTING_ID]);
        vi.spyOn(VenueModel.prototype, 'findIdsByOwnerId').mockResolvedValue([LISTING_ID]);
        // Raw rows, not an aggregate: the service must do the summing and filtering itself.
        vi.spyOn(EntityInteractionModel.prototype, 'getEngagementClickRows').mockResolvedValue({
            byKind: [
                { kind: EntityInteractionKindEnum.PHONE_CLICK, unique: 2, total: 3 },
                { kind: EntityInteractionKindEnum.WHATSAPP_CLICK, unique: 1, total: 2 },
                // A venue channel, but not an accommodation channel.
                { kind: EntityInteractionKindEnum.MAP_CLICK, unique: 9, total: 9 }
            ],
            daily: [{ date: '2026-12-06', total: 5 }]
        });
        vi.spyOn(EntityInteractionModel.prototype, 'getMeasurementStart').mockResolvedValue(
            new Date('2026-12-01T12:00:00.000Z')
        );
        vi.spyOn(EntityFavoriteActivityModel.prototype, 'getWindowStats').mockResolvedValue({
            periodSaves: 4,
            daily: [{ date: '2026-12-06', total: 4 }]
        });
        vi.spyOn(EntityFavoriteActivityModel.prototype, 'getMeasurementStart').mockResolvedValue(
            new Date('2026-12-01T12:00:00.000Z')
        );
        vi.spyOn(UserBookmarkModel.prototype, 'countDistinctActiveUsers').mockResolvedValue(3);
        const listing = {
            data: {
                id: LISTING_ID,
                ownerId: OWNER_ID,
                name: 'Cabañas del Río',
                slug: 'cabanas',
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                reviewsCount: 0,
                averageRating: 0
            }
        };
        vi.spyOn(AccommodationService.prototype, 'getById').mockResolvedValue(listing as never);
        vi.spyOn(VenueService.prototype, 'getById').mockResolvedValue(listing as never);
        vi.spyOn(entityViewService, 'getDailySeriesComparisonForOwnListing').mockResolvedValue({
            data: { current: [{ date: '2026-12-06', total: 1 }], previous: null }
        } as never);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    const cases = (['1d', '7d', '30d', '90d'] as const).flatMap((period) => [
        {
            period,
            vertical: 'accommodation',
            leaf: 'stats',
            router: protectedAccommodationEngagementStatsRoute,
            total: 5
        },
        {
            period,
            vertical: 'venue',
            leaf: 'engagement',
            router: protectedVenueEngagementRoute,
            total: 14
        }
    ]);

    it.each(
        cases
    )('returns identical $vertical engagement for $period from the route and MCP', async ({
        period,
        vertical,
        leaf,
        router,
        total
    }) => {
        const app = new Hono<AppBindings>();
        app.onError(createErrorHandler());
        app.use((context, next) => {
            context.set('actor', actor as never);
            return next();
        });
        app.route('/', router);

        const response = await app.request(`/${LISTING_ID}/${leaf}?window=${period}`);
        const fromRoute = (await response.json()).data.engagement;
        const outcome = await runTool({
            definition: getListingStatsTool,
            actor,
            input: { vertical, listingId: LISTING_ID, period },
            context: { channel: 'mcp' }
        });
        const fromTool = outcome.ok ? (outcome.data as { engagement?: unknown }).engagement : null;

        expect(response.status).toBe(200);
        expect(fromTool).toEqual(fromRoute);
        expect(fromRoute.window).toBe(period);
        expect(fromRoute.clicks.daily).toHaveLength(Number.parseInt(period, 10));
        expect(fromRoute.clicks.daily.at(-1)).toMatchObject({ date: '2026-12-06' });
        expect(fromRoute.clicks.total).toBe(total);
        expect(fromRoute.clicks.byKind.MAP_CLICK).toEqual(
            vertical === 'venue' ? { unique: 9, total: 9 } : undefined
        );
        expect(fromRoute.favorites).toMatchObject({ activeSaves: 3, periodSaves: 4 });
    });
});
