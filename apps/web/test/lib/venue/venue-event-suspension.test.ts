/**
 * @file venue-event-suspension.test.ts
 * @description HOS-2269: when a suspension still stands, when the public chip
 * shows, and that the agenda draft round trip never resets or sends it.
 */
import { describe, expect, it } from 'vitest';
import {
    buildAgendaPayload,
    draftFromRow,
    type VenueEventRow
} from '../../../src/lib/venue/venue-event-draft';
import {
    classifySuspensionError,
    isSuspendedForNextOccurrence,
    isSuspensionActive,
    readSuspendedDateFromResponse
} from '../../../src/lib/venue/venue-event-suspension';

/** Thursday 2026-12-17, 12:00 in Buenos Aires (15:00Z). */
const THURSDAY_NOON = new Date('2026-12-17T15:00:00Z');

describe('isSuspensionActive', () => {
    it('is active for today and the future, never for a past day or none', () => {
        expect(isSuspensionActive({ suspendedForDate: '2026-12-17', now: THURSDAY_NOON })).toBe(
            true
        );
        expect(isSuspensionActive({ suspendedForDate: '2026-12-24', now: THURSDAY_NOON })).toBe(
            true
        );
        expect(isSuspensionActive({ suspendedForDate: '2026-12-16', now: THURSDAY_NOON })).toBe(
            false
        );
        expect(isSuspensionActive({ suspendedForDate: null, now: THURSDAY_NOON })).toBe(false);
    });
});

describe('isSuspendedForNextOccurrence', () => {
    const weekly = { recurrence: 'weekly', date: null, weekday: 4 } as const;

    it('shows the chip for a weekly event suspended for its next date (today included)', () => {
        expect(
            isSuspendedForNextOccurrence({
                ...weekly,
                suspendedForDate: '2026-12-17',
                now: THURSDAY_NOON
            })
        ).toBe(true);
    });

    it('keeps the chip after the start time of the suspended day (until the day ends)', () => {
        const lateThursday = new Date('2026-12-18T01:30:00Z'); // 22:30 Thursday in Buenos Aires
        expect(
            isSuspendedForNextOccurrence({
                ...weekly,
                suspendedForDate: '2026-12-17',
                now: lateThursday
            })
        ).toBe(true);
    });

    it('drops the chip the day after, with no job (AC-6)', () => {
        const friday = new Date('2026-12-18T15:00:00Z');
        expect(
            isSuspendedForNextOccurrence({
                ...weekly,
                suspendedForDate: '2026-12-17',
                now: friday
            })
        ).toBe(false);
    });

    it('does not mark a weekly event whose next date is earlier than the suspended one', () => {
        const monday = new Date('2026-12-14T15:00:00Z');
        expect(
            isSuspendedForNextOccurrence({
                ...weekly,
                suspendedForDate: '2026-12-24',
                now: monday
            })
        ).toBe(false);
    });

    it('handles a one-off event only on its own date', () => {
        const once = { recurrence: 'once', date: '2026-12-20', weekday: null } as const;
        expect(
            isSuspendedForNextOccurrence({
                ...once,
                suspendedForDate: '2026-12-20',
                now: THURSDAY_NOON
            })
        ).toBe(true);
        expect(
            isSuspendedForNextOccurrence({
                ...once,
                suspendedForDate: '2026-12-21',
                now: THURSDAY_NOON
            })
        ).toBe(false);
    });

    it('never shows the chip for a suspended day that already passed', () => {
        expect(
            isSuspendedForNextOccurrence({
                recurrence: 'once',
                date: '2026-12-10',
                weekday: null,
                suspendedForDate: '2026-12-10',
                now: THURSDAY_NOON
            })
        ).toBe(false);
    });

    it('is false when nothing is suspended', () => {
        expect(
            isSuspendedForNextOccurrence({ ...weekly, suspendedForDate: null, now: THURSDAY_NOON })
        ).toBe(false);
    });
});

describe('suspend response helpers', () => {
    it('reads the day from a bare or wrapped event, and null when resumed', () => {
        expect(readSuspendedDateFromResponse({ suspendedForDate: '2026-12-24' })).toBe(
            '2026-12-24'
        );
        expect(readSuspendedDateFromResponse({ event: { suspendedForDate: null } })).toBeNull();
        expect(readSuspendedDateFromResponse({})).toBeUndefined();
        expect(readSuspendedDateFromResponse(null)).toBeUndefined();
    });

    it.each([
        [409, 'conflict'],
        [422, 'noNext'],
        [403, 'forbidden'],
        [404, 'generic'],
        [undefined, 'generic']
    ] as const)('maps status %s to %s', (status, kind) => {
        expect(classifySuspensionError(status)).toBe(kind);
    });
});

describe('agenda draft round trip (HOS-2269)', () => {
    const row: VenueEventRow = {
        id: 'e1',
        title: 'Jazz',
        description: null,
        recurrence: 'weekly',
        date: null,
        weekday: 4,
        startTime: '21:00',
        endTime: null,
        isActive: true,
        suspendedForDate: '2026-12-24'
    };

    it('keeps the suspension on the draft', () => {
        expect(draftFromRow(row).suspendedForDate).toBe('2026-12-24');
        expect(draftFromRow({ ...row, suspendedForDate: undefined }).suspendedForDate).toBeNull();
    });

    it('never sends suspendedForDate in the agenda PUT body, so saving cannot reset it', () => {
        const { events } = buildAgendaPayload([draftFromRow(row)]);

        expect(events).toHaveLength(1);
        expect(events[0]).not.toHaveProperty('suspendedForDate');
        expect(events[0]?.id).toBe('e1');
    });
});
