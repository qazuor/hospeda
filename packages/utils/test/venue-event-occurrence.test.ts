import { describe, expect, it } from 'vitest';
import { computeNextOccurrence, occurrenceStartInstant } from '../src/venue-event-occurrence';

// Argentina is UTC-3. 2026-12-20 is a Sunday.
const at = (iso: string) => new Date(iso);

describe('computeNextOccurrence', () => {
    describe('once', () => {
        it('returns the date when it starts after from', () => {
            const result = computeNextOccurrence({
                recurrence: 'once',
                date: '2026-12-25',
                weekday: null,
                startTime: '22:00',
                from: at('2026-12-20T15:00:00Z')
            });
            expect(result).toEqual({ date: '2026-12-25', startsAt: at('2026-12-26T01:00:00Z') });
        });

        it('returns null once it started', () => {
            expect(
                computeNextOccurrence({
                    recurrence: 'once',
                    date: '2026-12-20',
                    weekday: null,
                    startTime: '10:00',
                    from: at('2026-12-20T13:00:01Z')
                })
            ).toBeNull();
        });

        it('returns null when it starts exactly at from', () => {
            expect(
                computeNextOccurrence({
                    recurrence: 'once',
                    date: '2026-12-20',
                    weekday: null,
                    startTime: '10:00',
                    from: at('2026-12-20T13:00:00Z')
                })
            ).toBeNull();
        });

        it('returns null without a date', () => {
            expect(
                computeNextOccurrence({
                    recurrence: 'once',
                    date: null,
                    weekday: null,
                    startTime: '10:00',
                    from: at('2026-12-20T13:00:00Z')
                })
            ).toBeNull();
        });
    });

    describe('weekly', () => {
        it('returns today when the weekday matches and the start is still ahead', () => {
            // Sunday 2026-12-20 12:00 local = 15:00Z; event Sunday 21:00
            const result = computeNextOccurrence({
                recurrence: 'weekly',
                date: null,
                weekday: 0,
                startTime: '21:00',
                from: at('2026-12-20T15:00:00Z')
            });
            expect(result?.date).toBe('2026-12-20');
        });

        it('returns the same weekday NEXT week once today start passed', () => {
            // Sunday 22:00 local = Monday 01:00Z; event Sunday 21:00
            const result = computeNextOccurrence({
                recurrence: 'weekly',
                date: null,
                weekday: 0,
                startTime: '21:00',
                from: at('2026-12-21T01:00:00Z')
            });
            expect(result?.date).toBe('2026-12-27');
        });

        it('uses the local day, not the UTC day, as today', () => {
            // 2026-12-20T23:30 local Sunday = 2026-12-21T02:30Z (UTC says Monday)
            const result = computeNextOccurrence({
                recurrence: 'weekly',
                date: null,
                weekday: 0,
                startTime: '23:45',
                from: at('2026-12-21T02:30:00Z')
            });
            expect(result?.date).toBe('2026-12-20');
        });

        it('finds a later weekday in the same week', () => {
            const result = computeNextOccurrence({
                recurrence: 'weekly',
                date: null,
                weekday: 5,
                startTime: '23:00',
                from: at('2026-12-20T15:00:00Z')
            });
            expect(result).toEqual({ date: '2026-12-25', startsAt: at('2026-12-26T02:00:00Z') });
        });

        it('keeps a midnight-crossing event on the day it starts', () => {
            const result = computeNextOccurrence({
                recurrence: 'weekly',
                date: null,
                weekday: 6,
                startTime: '22:00',
                from: at('2026-12-20T15:00:00Z')
            });
            expect(result?.date).toBe('2026-12-26');
        });

        it('returns null for a missing or invalid weekday', () => {
            const base = {
                recurrence: 'weekly' as const,
                date: null,
                startTime: '22:00',
                from: at('2026-12-20T15:00:00Z')
            };
            expect(computeNextOccurrence({ ...base, weekday: null })).toBeNull();
            expect(computeNextOccurrence({ ...base, weekday: 7 })).toBeNull();
        });
    });
});

describe('occurrenceStartInstant', () => {
    it('accepts HH:MM:SS', () => {
        expect(occurrenceStartInstant({ date: '2026-12-20', startTime: '10:30:00' })).toEqual(
            at('2026-12-20T13:30:00Z')
        );
    });

    it('rejects an invalid time', () => {
        expect(() => occurrenceStartInstant({ date: '2026-12-20', startTime: '25:00' })).toThrow();
    });
});
