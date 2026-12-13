import { ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingEngagementService } from '../../../src/services/listingEngagement/listingEngagement.service';

const LISTING_ID = '550e8400-e29b-41d4-a716-446655440000';
const OWNER_ID = '770e8400-e29b-41d4-a716-446655440000';
/** 15:00 in Argentina on 2026-08-14. */
const NOW = new Date('2026-08-14T18:00:00.000Z');

describe('ListingEngagementService.getForOwner (HOS-2187)', () => {
    const getEngagementClickRows = vi.fn();
    const getClickStart = vi.fn();
    const getWindowStats = vi.fn();
    const getFavoriteStart = vi.fn();
    const count = vi.fn();
    const findIdsByOwnerId = vi.fn();
    let service: ListingEngagementService;

    beforeEach(() => {
        vi.clearAllMocks();
        findIdsByOwnerId.mockResolvedValue([LISTING_ID]);
        getEngagementClickRows.mockResolvedValue({ byKind: [], daily: [] });
        getClickStart.mockResolvedValue(new Date('2026-08-10T12:00:00.000Z'));
        getWindowStats.mockResolvedValue({ periodSaves: 0, daily: [] });
        getFavoriteStart.mockResolvedValue(new Date('2026-08-10T12:00:00.000Z'));
        count.mockResolvedValue(0);
        service = new ListingEngagementService({
            interactionModel: {
                getEngagementClickRows,
                getMeasurementStart: getClickStart
            } as never,
            favoriteModel: {
                getWindowStats,
                getMeasurementStart: getFavoriteStart
            } as never,
            bookmarkModel: { countDistinctActiveUsers: count } as never,
            ownerModels: {
                [VerticalEnum.ACCOMMODATION]: { findIdsByOwnerId },
                [VerticalEnum.EXPERIENCE]: { findIdsByOwnerId },
                [VerticalEnum.VENUE]: { findIdsByOwnerId }
            }
        });
    });

    it('answers NOT_FOUND for a listing the caller does not own (foreign looks like missing)', async () => {
        findIdsByOwnerId.mockResolvedValue(['someone-elses']);

        await expect(
            service.getForOwner({
                ownerUserId: OWNER_ID,
                vertical: VerticalEnum.ACCOMMODATION,
                listingId: LISTING_ID,
                window: '7d',
                now: NOW
            })
        ).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
        expect(getEngagementClickRows).not.toHaveBeenCalled();
    });

    it('reports only the channels the vertical offers, with zeros for the untouched ones', async () => {
        getEngagementClickRows.mockResolvedValue({
            byKind: [
                { kind: 'PHONE_CLICK', unique: 2, total: 3 },
                { kind: 'WHATSAPP_CLICK', unique: 1, total: 1 }
            ],
            daily: [{ date: '2026-08-14', total: 4 }]
        });

        const experience = await service.getForOwner({
            ownerUserId: OWNER_ID,
            vertical: VerticalEnum.EXPERIENCE,
            listingId: LISTING_ID,
            window: '1d',
            now: NOW
        });

        // Experiences offer phone, website and WhatsApp (HOS-2973); a kind outside
        // that set is never reported.
        expect(Object.keys(experience.clicks.byKind).sort()).toEqual([
            'PHONE_CLICK',
            'WEBSITE_CLICK',
            'WHATSAPP_CLICK'
        ]);
        expect(experience.clicks.byKind.WHATSAPP_CLICK).toEqual({ unique: 1, total: 1 });
        expect(experience.clicks.total).toBe(4);
    });

    it('sums the venue channels and keeps the 90-day window', async () => {
        getEngagementClickRows.mockResolvedValue({
            byKind: [
                { kind: 'PHONE_CLICK', unique: 1, total: 2 },
                { kind: 'TICKET_CLICK', unique: 1, total: 5 }
            ],
            daily: []
        });

        const venue = await service.getForOwner({
            ownerUserId: OWNER_ID,
            vertical: VerticalEnum.VENUE,
            listingId: LISTING_ID,
            window: '90d',
            now: NOW
        });

        expect(getEngagementClickRows).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'VENUE', windowDays: 90 })
        );
        expect(venue.clicks.total).toBe(7);
        expect(venue.clicks.daily).toHaveLength(90);
    });

    it('marks days before the first recorded tap as not measured (null), not zero', async () => {
        getClickStart.mockResolvedValue(new Date('2026-08-13T12:00:00.000Z'));
        getEngagementClickRows.mockResolvedValue({
            byKind: [],
            daily: [{ date: '2026-08-13', total: 2 }]
        });

        const result = await service.getForOwner({
            ownerUserId: OWNER_ID,
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: LISTING_ID,
            window: '7d',
            now: NOW
        });

        const byDate = Object.fromEntries(result.clicks.daily.map((d) => [d.date, d.total]));
        expect(byDate['2026-08-12']).toBeNull();
        expect(byDate['2026-08-13']).toBe(2);
        expect(byDate['2026-08-14']).toBe(0);
        expect(result.clicks.measuredSince).toBe('2026-08-13T12:00:00.000Z');
    });

    it('reports every day as not measured when nothing was ever recorded', async () => {
        getClickStart.mockResolvedValue(null);
        getFavoriteStart.mockResolvedValue(null);

        const result = await service.getForOwner({
            ownerUserId: OWNER_ID,
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: LISTING_ID,
            window: '7d',
            now: NOW
        });

        expect(result.clicks.measuredSince).toBeNull();
        expect(result.clicks.daily.every((d) => d.total === null)).toBe(true);
        expect(result.favorites.measuredSince).toBeNull();
        // Totals are "not measured", never a confident zero.
        expect(result.clicks.total).toBeNull();
        expect(
            Object.values(result.clicks.byKind).every((c) => c.total === null && c.unique === null)
        ).toBe(true);
        expect(result.favorites.periodSaves).toBeNull();
        // The current snapshot is a real read of today's data, not a measurement window.
        expect(result.favorites.activeSaves).toBe(0);
    });

    it('reports null totals when counting only begins after the window ends', async () => {
        // First event is in the future relative to the window end (e.g. a clock-skewed start).
        getClickStart.mockResolvedValue(new Date('2026-08-20T12:00:00.000Z'));
        getFavoriteStart.mockResolvedValue(new Date('2026-08-20T12:00:00.000Z'));

        const result = await service.getForOwner({
            ownerUserId: OWNER_ID,
            vertical: VerticalEnum.VENUE,
            listingId: LISTING_ID,
            window: '7d',
            now: NOW
        });

        expect(result.clicks.total).toBeNull();
        expect(result.favorites.periodSaves).toBeNull();
    });

    it('keeps real zeros once counting began inside the window, and uses the first EVENT as the start', async () => {
        getClickStart.mockResolvedValue(new Date('2026-08-14T17:30:00.000Z'));

        const result = await service.getForOwner({
            ownerUserId: OWNER_ID,
            vertical: VerticalEnum.VENUE,
            listingId: LISTING_ID,
            window: '1d',
            now: NOW
        });

        expect(result.clicks.measuredSince).toBe('2026-08-14T17:30:00.000Z');
        expect(result.clicks.total).toBe(0);
        expect(result.clicks.byKind.PHONE_CLICK).toEqual({ unique: 0, total: 0 });
    });

    it('reports the current snapshot and the period activity as two different numbers', async () => {
        count.mockResolvedValue(3);
        getWindowStats.mockResolvedValue({
            periodSaves: 5,
            daily: [{ date: '2026-08-14', total: 5 }]
        });

        const result = await service.getForOwner({
            ownerUserId: OWNER_ID,
            vertical: VerticalEnum.ACCOMMODATION,
            listingId: LISTING_ID,
            window: '30d',
            now: NOW
        });

        // Two saves were undone after being counted: activity stays 5, the snapshot is 3.
        expect(result.favorites.activeSaves).toBe(3);
        expect(result.favorites.periodSaves).toBe(5);
        // Regression: the snapshot asks for DISTINCT accounts, so two concurrent saves of
        // one account (two active rows) cannot inflate it.
        expect(count).toHaveBeenCalledWith({ entityId: LISTING_ID, entityType: 'ACCOMMODATION' });
    });
});
