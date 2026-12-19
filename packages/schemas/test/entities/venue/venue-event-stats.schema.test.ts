import { describe, expect, it } from 'vitest';
import {
    VenueEventStatsOutputSchema,
    VenueEventStatsWindowSchema
} from '../../../src/entities/venue/subtypes/venue.event-stats.schema.js';

const VALID_OUTPUT = {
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
        },
        {
            eventId: '770e8400-e29b-41d4-a716-446655440000',
            title: 'Happy hour',
            recurrence: 'weekly',
            date: null,
            weekday: 4,
            isActive: false,
            isPast: false,
            metrics: {
                views: { total: 0, unique: 0 },
                ticketClicks: { total: 0, unique: 0 },
                notifyMe: null,
                guestList: null
            }
        }
    ]
} as const;

describe('venue event stats schemas (HOS-2265)', () => {
    it('accepts only 7, 30 and 90 day windows', () => {
        expect(VenueEventStatsWindowSchema.safeParse('90d').success).toBe(true);
        expect(VenueEventStatsWindowSchema.safeParse('30d').success).toBe(true);
        expect(VenueEventStatsWindowSchema.safeParse('7d').success).toBe(true);
        expect(VenueEventStatsWindowSchema.safeParse('1y').success).toBe(false);
    });

    it('accepts the full output shape', () => {
        expect(VenueEventStatsOutputSchema.safeParse(VALID_OUTPUT).success).toBe(true);
    });

    it('rejects a missing future metric (notifyMe/guestList are required, null-valued)', () => {
        const { notifyMe: _n, ...metrics } = VALID_OUTPUT.items[0].metrics;
        const result = VenueEventStatsOutputSchema.safeParse({
            ...VALID_OUTPUT,
            items: [{ ...VALID_OUTPUT.items[0], metrics }]
        });
        expect(result.success).toBe(false);
    });

    it('rejects negative totals', () => {
        const result = VenueEventStatsOutputSchema.safeParse({
            ...VALID_OUTPUT,
            items: [
                {
                    ...VALID_OUTPUT.items[0],
                    metrics: {
                        ...VALID_OUTPUT.items[0].metrics,
                        views: { total: -1, unique: 0 }
                    }
                }
            ]
        });
        expect(result.success).toBe(false);
    });

    it('rejects a recurrence/date/weekday mismatch', () => {
        const result = VenueEventStatsOutputSchema.safeParse({
            ...VALID_OUTPUT,
            items: [
                {
                    ...VALID_OUTPUT.items[0],
                    recurrence: 'weekly',
                    date: null,
                    weekday: 99
                }
            ]
        });
        expect(result.success).toBe(false);
    });
});
