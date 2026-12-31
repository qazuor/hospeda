import { describe, expect, it } from 'vitest';
import {
    areAllDeparturesFull,
    argentinaMonthDay,
    departurePatch,
    experienceOwnerActions,
    formatSeasonDay,
    groupByDeparture,
    isDepartureFull,
    isInSeason,
    readDepartureReason,
    readRetryAfterMinutes,
    validateReservationForm
} from '../../../src/lib/experience/departure-view';
import { formatDepartureDateTime } from '../../../src/lib/experience/format-departure-date';

const now = Date.parse('2026-12-16T15:00:00Z');
const past = '2026-12-16T14:00:00Z';
const future = '2026-12-20T14:00:00Z';

describe('full states', () => {
    it('is full when marked full or with no seat left, never without capacity', () => {
        expect(isDepartureFull({ status: 'FULL', remaining: 4 })).toBe(true);
        expect(isDepartureFull({ status: 'SCHEDULED', remaining: 0 })).toBe(true);
        expect(isDepartureFull({ status: 'SCHEDULED', remaining: 1 })).toBe(false);
        expect(isDepartureFull({ status: 'SCHEDULED', remaining: null })).toBe(false);
    });

    it('is all-full only over upcoming departures, and never with none', () => {
        const full = { startsAt: future, full: true };
        const open = { startsAt: future, full: false };
        const gone = { startsAt: past, full: false };

        expect(areAllDeparturesFull({ departures: [full, gone], now })).toBe(true);
        expect(areAllDeparturesFull({ departures: [full, open], now })).toBe(false);
        expect(areAllDeparturesFull({ departures: [gone], now })).toBe(false);
        expect(areAllDeparturesFull({ departures: [], now })).toBe(false);
    });
});

describe('season', () => {
    it('covers both bounds, within a year and across two', () => {
        const summer = { start: '12-01', end: '03-31' };
        expect(isInSeason({ ...summer, monthDay: '12-01' })).toBe(true);
        expect(isInSeason({ ...summer, monthDay: '03-31' })).toBe(true);
        expect(isInSeason({ ...summer, monthDay: '01-15' })).toBe(true);
        expect(isInSeason({ ...summer, monthDay: '04-01' })).toBe(false);
        expect(isInSeason({ start: '03-01', end: '05-31', monthDay: '06-01' })).toBe(false);
    });

    it('reads today on the Argentina calendar and writes a bound in words', () => {
        expect(argentinaMonthDay({ now: new Date('2026-12-01T02:00:00Z') })).toBe('11-30');
        expect(formatSeasonDay({ value: '12-01', locale: 'es' })).toBe('1 de diciembre');
    });
});

describe('validateReservationForm', () => {
    const valid = { contactName: ' Ana ', contactPhone: '+54 9 3442 123456', remaining: 3 };

    it('accepts up to the remaining seats and trims the name', () => {
        expect(validateReservationForm({ ...valid, partySize: '3' })).toMatchObject({
            ok: true,
            partySize: 3,
            contactName: 'Ana'
        });
    });

    it.each(['0', '4', '1.5', ''])('rejects the party size «%s»', (partySize) => {
        expect(validateReservationForm({ ...valid, partySize })).toEqual({
            ok: false,
            error: 'partySize'
        });
    });

    it('caps at 50 when the departure has no capacity', () => {
        const input = { ...valid, remaining: null };
        expect(validateReservationForm({ ...input, partySize: '50' }).ok).toBe(true);
        expect(validateReservationForm({ ...input, partySize: '51' }).ok).toBe(false);
    });

    it('asks for a name and a usable phone', () => {
        expect(validateReservationForm({ ...valid, partySize: '1', contactName: ' ' })).toEqual({
            ok: false,
            error: 'name'
        });
        expect(validateReservationForm({ ...valid, partySize: '1', contactPhone: 'x' })).toEqual({
            ok: false,
            error: 'phone'
        });
    });
});

describe('past departures', () => {
    it('offers no owner action once started', () => {
        expect(experienceOwnerActions({ status: 'REQUESTED', startsAt: past, now })).toEqual([]);
        expect(experienceOwnerActions({ status: 'CONFIRMED', startsAt: past, now })).toEqual([]);
        expect(experienceOwnerActions({ status: 'REQUESTED', startsAt: future, now })).toEqual([
            'accept',
            'reject'
        ]);
        expect(experienceOwnerActions({ status: 'CONFIRMED', startsAt: future, now })).toEqual([
            'cancel'
        ]);
        expect(experienceOwnerActions({ status: 'REJECTED', startsAt: future, now })).toEqual([]);
    });
});

describe('departurePatch', () => {
    const before = {
        startsAt: '2099-01-01T12:00:30.000Z',
        capacity: 10,
        status: 'FULL' as const,
        notes: null,
        guideId: null
    };

    it('sends only what changed, so an automatic FULL is not turned manual', () => {
        const after = { ...before, startsAt: '2099-01-01T12:00:00.000Z', notes: 'Muelle' };

        expect(departurePatch({ before, after })).toEqual({ notes: 'Muelle' });
    });
});

describe('readDepartureReason', () => {
    it('reads a known reason from either place and ignores the rest', () => {
        expect(readDepartureReason({ error: { reason: 'DEPARTURE_STARTED' } })).toBe(
            'DEPARTURE_STARTED'
        );
        expect(readDepartureReason({ error: { details: { reason: 'NO_AVAILABILITY' } } })).toBe(
            'NO_AVAILABILITY'
        );
        expect(readDepartureReason({ error: { reason: 'OTHER' } })).toBeNull();
    });
});

describe('readRetryAfterMinutes', () => {
    it('turns the API wait in seconds into whole minutes, rounded up', () => {
        // The staging smoke saw 3414s behind a «wait a few seconds» message.
        expect(
            readRetryAfterMinutes({
                error: { code: 'RATE_LIMIT_EXCEEDED', details: { retryAfter: 3414 } }
            })
        ).toBe(57);
    });

    it('never promises less than one minute', () => {
        expect(
            readRetryAfterMinutes({
                error: { code: 'RATE_LIMIT_EXCEEDED', details: { retryAfter: 5 } }
            })
        ).toBe(1);
    });

    it('is null for other errors or a missing wait', () => {
        expect(
            readRetryAfterMinutes({
                error: { code: 'VALIDATION_ERROR', details: { retryAfter: 60 } }
            })
        ).toBeNull();
        expect(readRetryAfterMinutes({ error: { code: 'RATE_LIMIT_EXCEEDED' } })).toBeNull();
        expect(
            readRetryAfterMinutes({
                error: { code: 'RATE_LIMIT_EXCEEDED', details: { retryAfter: 'soon' } }
            })
        ).toBeNull();
    });
});

describe('groupByDeparture', () => {
    it('puts upcoming requests first, then upcoming by date, then past most recent first', () => {
        const row = (departureId: string, startsAt: string, status: 'CONFIRMED' | 'REQUESTED') => ({
            departureId,
            startsAt,
            status
        });
        const items = [
            row('old', '2020-01-01T00:00:00Z', 'REQUESTED'),
            row('a', '2099-01-01T00:00:00Z', 'CONFIRMED'),
            row('c', '2099-01-03T00:00:00Z', 'REQUESTED'),
            row('recent', '2021-01-01T00:00:00Z', 'CONFIRMED'),
            row('b', '2099-01-02T00:00:00Z', 'REQUESTED')
        ];

        const groups = groupByDeparture({ items, now: Date.parse('2026-01-01T00:00:00Z') });

        expect(groups.map((group) => group.departureId)).toEqual(['b', 'c', 'a', 'recent', 'old']);
    });
});

describe('formatDepartureDateTime (P-413)', () => {
    it.each([
        ['es', /^mar/],
        ['en', /^Tue/],
        ['pt', /^ter/]
    ])('leads with the weekday in %s, on the Argentina calendar', (locale, weekday) => {
        // 02:00 UTC on Wednesday is still Tuesday 23:00 in Argentina.
        const text = formatDepartureDateTime({ startsAt: '2026-12-30T02:00:00Z', locale });
        expect(text).toMatch(weekday);
        expect(text).toContain('29');
    });
});
