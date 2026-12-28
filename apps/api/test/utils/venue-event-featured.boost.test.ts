/**
 * HOS-2288: per-event featured resolution (venue flag OR a live add-on boost,
 * minus a one-off already past) and the featured-first order of the agenda.
 */
import { describe, expect, it } from 'vitest';
import { resolvePublicEventsIsFeatured } from '../../src/utils/venue-event-featured';

/** 2026-11-17 (Tuesday) 12:00 in Buenos Aires (UTC-3). */
const NOW = new Date('2026-11-17T15:00:00Z');

const weekly = (id: string) => ({
    id,
    recurrence: 'weekly' as const,
    date: null,
    weekday: 4,
    startTime: '21:00',
    endTime: null
});
const once = (id: string, date: string) => ({
    id,
    recurrence: 'once' as const,
    date,
    weekday: null,
    startTime: '21:00',
    endTime: '23:00'
});

const run = (input: {
    events: ReturnType<typeof weekly | typeof once>[];
    venueFeatured?: boolean;
    boosted?: string[];
    now?: Date;
}) =>
    resolvePublicEventsIsFeatured({
        events: input.events,
        venueFeatured: input.venueFeatured ?? false,
        boostedEventIds: new Set(input.boosted ?? []),
        now: input.now ?? NOW
    }).map((e) => [e.id, e.isFeatured]);

describe('resolvePublicEventsIsFeatured', () => {
    it('features every event of a featured venue and orders them by next occurrence', () => {
        // Tuesday 17: the weekly Thursday (19) comes before the one-off of Friday 20.
        expect(
            run({ events: [once('a', '2026-11-20'), weekly('b')], venueFeatured: true })
        ).toEqual([
            ['b', true],
            ['a', true]
        ]);
    });

    it('features a boosted weekly event and moves it first', () => {
        expect(run({ events: [once('a', '2026-11-20'), weekly('b')], boosted: ['b'] })).toEqual([
            ['b', true],
            ['a', false]
        ]);
    });

    it('features a boosted future one-off', () => {
        expect(run({ events: [weekly('a'), once('b', '2026-11-20')], boosted: ['b'] })).toEqual([
            ['b', true],
            ['a', false]
        ]);
    });

    it('AC-3: drops the mark of a boosted one-off once its date passed', () => {
        const after = new Date('2026-11-21T15:00:00Z');
        expect(run({ events: [once('a', '2026-11-20')], boosted: ['a'], now: after })).toEqual([
            ['a', false]
        ]);
    });

    it('AC-3: still features it during the event day', () => {
        const during = new Date('2026-11-20T23:30:00Z'); // 20:30 in AR
        expect(run({ events: [once('a', '2026-11-20')], boosted: ['a'], now: during })).toEqual([
            ['a', true]
        ]);
    });

    it('AC-4: a weekly event keeps the mark whatever the date', () => {
        const later = new Date('2026-11-24T15:00:00Z');
        expect(run({ events: [weekly('a')], boosted: ['a'], now: later })).toEqual([['a', true]]);
    });

    it('does not feature an event that is not boosted', () => {
        expect(run({ events: [weekly('a'), weekly('b')] })).toEqual([
            ['a', false],
            ['b', false]
        ]);
    });

    it('ignores a boost for an event of another venue', () => {
        expect(run({ events: [weekly('a')], boosted: ['zzz'] })).toEqual([['a', false]]);
    });

    it('AC-5: no boost id means no mark (an expired add-on is not returned by the read)', () => {
        expect(run({ events: [weekly('a')], boosted: [] })).toEqual([['a', false]]);
    });

    it('keeps the incoming order among featured and among the rest', () => {
        expect(
            run({
                events: [weekly('a'), weekly('b'), weekly('c'), weekly('d')],
                boosted: ['d', 'b']
            })
        ).toEqual([
            ['b', true],
            ['d', true],
            ['a', false],
            ['c', false]
        ]);
    });
});
