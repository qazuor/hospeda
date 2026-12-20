/**
 * Unit tests for the re-arm decision of «Avisame para la próxima fecha» (HOS-2267 OQ-6).
 * Times: Argentina is UTC-3. 2026-12-25 is a Friday.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@repo/db', () => ({
    getDb: vi.fn(),
    venueEvents: {},
    venueEventSubscriptions: {}
}));

import {
    decideRearmDate,
    type RearmEventFacts
} from '../../../src/utils/venue-notifications/rearm';

const FRIDAY_WEEKLY: RearmEventFacts = {
    recurrence: 'weekly',
    date: null,
    weekday: 5,
    startTime: '21:00:00',
    suspendedForDate: '2026-12-25',
    isActive: true
};

const decide = (event: Partial<RearmEventFacts>, now: string) =>
    decideRearmDate({ event: { ...FRIDAY_WEEKLY, ...event }, now: new Date(now) });

describe('decideRearmDate', () => {
    it('skips the suspended Friday and picks the next one, before the suspended date', () => {
        expect(decide({}, '2026-12-22T15:00:00Z')).toBe('2027-01-01');
    });

    it('picks the next Friday after the suspended date has passed', () => {
        expect(decide({}, '2026-12-27T15:00:00Z')).toBe('2027-01-01');
    });

    it('picks the very next date when the suspension is over or never existed', () => {
        expect(decide({ suspendedForDate: null }, '2026-12-22T15:00:00Z')).toBe('2026-12-25');
        expect(decide({ suspendedForDate: '2026-12-18' }, '2026-12-22T15:00:00Z')).toBe(
            '2026-12-25'
        );
    });

    it('answers null for a parked or finished event', () => {
        expect(decide({ isActive: false }, '2026-12-22T15:00:00Z')).toBeNull();
        expect(
            decide(
                { recurrence: 'once', date: '2026-12-25', weekday: null, suspendedForDate: null },
                '2026-12-26T15:00:00Z'
            )
        ).toBeNull();
    });

    it('answers null for a one-off event whose only date is the suspended one', () => {
        expect(
            decide(
                { recurrence: 'once', date: '2026-12-25', weekday: null },
                '2026-12-22T15:00:00Z'
            )
        ).toBeNull();
    });
});
