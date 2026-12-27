/**
 * venue.event-stats.test.ts
 *
 * Unit tests for `getVenueEventStats` (HOS-2265): the aggregation of per-event
 * `views`/`ticketClicks`, the `null` future metrics, agenda ordering, and the
 * venue filter. The venue model is passed in; `VenueEventModel` and
 * `EntityInteractionModel` are mocked, so no live DB is touched.
 */

import type { VenueModel } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockEventFindAll = vi.fn();
const mockGetEventStats = vi.fn();

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        VenueEventModel: vi.fn(function () {
            return { findAll: mockEventFindAll };
        }),
        EntityInteractionModel: vi.fn(function () {
            return { getEventStatsForVenue: mockGetEventStats };
        })
    };
});

import { getVenueEventStats } from '../../../src/services/venue/venue.event-stats';

const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const EVENT_1 = '22222222-2222-4222-8222-222222222222';
const EVENT_2 = '33333333-3333-4333-8333-333333333333';

const venueModel = { findById: vi.fn() };

const event1 = {
    id: EVENT_1,
    venueId: VENUE_ID,
    title: 'Cena show',
    description: null,
    recurrence: 'once',
    date: '2026-12-20',
    weekday: null,
    startTime: '21:00',
    endTime: null,
    ticketUrl: null,
    isActive: true,
    displayOrder: 1,
    createdAt: new Date(),
    updatedAt: new Date()
};

const event2 = {
    id: EVENT_2,
    venueId: VENUE_ID,
    title: 'Happy hour',
    description: null,
    recurrence: 'weekly',
    date: null,
    weekday: 4,
    startTime: '18:00',
    endTime: '20:00',
    ticketUrl: null,
    isActive: true,
    displayOrder: 0,
    createdAt: new Date(),
    updatedAt: new Date()
};

beforeEach(() => {
    // `isPast` is computed against the real clock, and `event1` is a one-off
    // dated 2026-12-20. Pin "now" before that date so the fixture does not
    // expire with the calendar (it did on 2026-12-21).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T12:00:00-03:00'));
    vi.clearAllMocks();
    venueModel.findById.mockResolvedValue({ id: VENUE_ID, deletedAt: null });
    mockEventFindAll.mockResolvedValue({ items: [event1, event2] });
    mockGetEventStats.mockResolvedValue([]);
});

afterEach(() => {
    vi.useRealTimers();
});

describe('getVenueEventStats', () => {
    it('aggregates views and ticketClicks per event and answers the wire shape', async () => {
        mockGetEventStats.mockResolvedValue([
            { eventId: EVENT_1, kind: 'EVENT_IMPRESSION', unique: 9, total: 12 },
            { eventId: EVENT_1, kind: 'TICKET_CLICK', unique: 3, total: 4 },
            { eventId: EVENT_2, kind: 'EVENT_IMPRESSION', unique: 1, total: 1 }
        ]);

        const result = await getVenueEventStats(venueModel as unknown as VenueModel, {
            venueId: VENUE_ID,
            window: '30d'
        });

        expect(result).toEqual({
            data: {
                window: '30d',
                items: [
                    {
                        eventId: EVENT_2,
                        title: 'Happy hour',
                        recurrence: 'weekly',
                        date: null,
                        weekday: 4,
                        isActive: true,
                        isPast: false,
                        metrics: {
                            views: { total: 1, unique: 1 },
                            ticketClicks: { total: 0, unique: 0 },
                            notifyMe: null,
                            guestList: null
                        }
                    },
                    {
                        eventId: EVENT_1,
                        title: 'Cena show',
                        recurrence: 'once',
                        date: '2026-12-20',
                        weekday: null,
                        isActive: true,
                        isPast: false,
                        metrics: {
                            views: { total: 12, unique: 9 },
                            ticketClicks: { total: 4, unique: 3 },
                            notifyMe: null,
                            guestList: null
                        }
                    }
                ]
            }
        });
    });

    it('filters by the venue and passes only its own event ids to the model', async () => {
        await getVenueEventStats(venueModel as unknown as VenueModel, {
            venueId: VENUE_ID,
            window: '7d'
        });

        expect(mockEventFindAll).toHaveBeenCalledWith(
            { venueId: VENUE_ID },
            { pageSize: 200 },
            undefined,
            undefined
        );
        expect(mockGetEventStats).toHaveBeenCalledWith(
            expect.objectContaining({
                entityId: VENUE_ID,
                eventIds: [EVENT_2, EVENT_1],
                windowDays: 7
            }),
            undefined
        );
    });

    it('answers null for the future metrics and validates the window', async () => {
        const result = await getVenueEventStats(venueModel as unknown as VenueModel, {
            venueId: VENUE_ID,
            window: '90d'
        });

        if (!result.data) throw new Error('expected data');
        for (const item of result.data.items) {
            expect(item.metrics.notifyMe).toBeNull();
            expect(item.metrics.guestList).toBeNull();
        }

        const bad = await getVenueEventStats(venueModel as unknown as VenueModel, {
            venueId: VENUE_ID,
            window: '1y' as never
        });
        expect(bad).toEqual({
            error: {
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: 'zodError.venue.eventStats.window.invalid'
            }
        });
    });

    it('answers NOT_FOUND for a missing venue', async () => {
        venueModel.findById.mockResolvedValue(null);

        const result = await getVenueEventStats(venueModel as unknown as VenueModel, {
            venueId: VENUE_ID,
            window: '30d'
        });

        expect(result).toEqual({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'venue listing not found' }
        });
        expect(mockGetEventStats).not.toHaveBeenCalled();
    });
});
