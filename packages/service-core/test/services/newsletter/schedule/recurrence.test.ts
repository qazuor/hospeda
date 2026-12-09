import { NewsletterScheduleFrequencyEnum as Frequency } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    computeSlots,
    intervalHours,
    nextSlotAt,
    slotsBetween
} from '../../../../src/services/newsletter/schedule/recurrence.js';

describe('market recurrence', () => {
    const from = new Date('2026-12-08T13:00:00Z');
    const weekly = { frequency: Frequency.WEEKLY, weekday: 1, timeOfDayMinutes: 540 } as const;

    it('advances from Tuesday to Monday 09:00 AR and recalculates for a Thursday edit', () => {
        expect(nextSlotAt({ recurrence: weekly, after: from }).toISOString()).toBe(
            '2026-12-14T12:00:00.000Z'
        );
        expect(
            nextSlotAt({
                recurrence: { ...weekly, weekday: 4, timeOfDayMinutes: 1080 },
                after: from
            }).toISOString()
        ).toBe('2026-12-10T21:00:00.000Z');
    });

    it('uses (after, until] and handles a Sunday slot on the next UTC date', () => {
        const recurrence = { ...weekly, weekday: 7, timeOfDayMinutes: 1380 };
        const afterExclusive = new Date('2026-12-28T02:00:00Z');
        const untilInclusive = new Date('2027-01-04T02:00:00Z');
        expect(slotsBetween({ recurrence, afterExclusive, untilInclusive })).toEqual([
            untilInclusive
        ]);
    });

    it('rolls through years and short months without drifting', () => {
        const recurrence = {
            frequency: Frequency.MONTHLY,
            dayOfMonth: 28,
            timeOfDayMinutes: 0
        } as const;
        expect(
            computeSlots({ recurrence, from: new Date('2026-12-28T03:00:00Z'), count: 3 }).map(
                (slot) => slot.toISOString()
            )
        ).toEqual([
            '2027-01-28T03:00:00.000Z',
            '2027-02-28T03:00:00.000Z',
            '2027-03-28T03:00:00.000Z'
        ]);
        expect(intervalHours(recurrence)).toBe(672);
    });
});
