import { describe, expect, it } from 'vitest';
import {
    buildStatsTypeNames,
    countryName,
    formatStatDate,
    formatStatValue,
    regionName,
    resolveTrackingModeNote
} from '../../../src/components/stats/public-stats-format';

describe('formatStatValue', () => {
    it('puts a plus in front of an approximate value only', () => {
        expect(formatStatValue({ value: 2300, approximate: true, locale: 'es' })).toBe('+2.300');
        expect(formatStatValue({ value: 2300, locale: 'es' })).toBe('2.300');
        expect(formatStatValue({ value: 2300, approximate: true, locale: 'en' })).toBe('+2,300');
    });
});

describe('formatStatDate', () => {
    it('does not shift a calendar date a day in any timezone', () => {
        expect(formatStatDate({ date: '2026-12-01', locale: 'en' })).toContain('1');
        expect(formatStatDate({ date: '2026-12-01', locale: 'en' })).toContain('Dec');
    });
});

describe('names', () => {
    it('resolves countries and Argentine provinces', () => {
        expect(countryName({ code: 'AR', locale: 'es' })).toBe('Argentina');
        expect(regionName({ key: 'AR-E', locale: 'es' })).toBe('Entre Ríos');
        expect(regionName({ key: 'US-CA', locale: 'es' })).toBe('US-CA');
    });
});

describe('resolveTrackingModeNote', () => {
    const history = [
        { mode: 'all' as const, since: '2026-10-01T00:00:00.000Z' },
        { mode: 'consent' as const, since: '2026-12-10T00:00:00.000Z' }
    ];

    it('flags a change inside the period (AC-16)', () => {
        const note = resolveTrackingModeNote({ history, from: '2026-12-01', to: '2026-12-23' });
        expect(note).toEqual({ mode: 'consent', since: '2026-12-10', changedInPeriod: true });
    });

    it('does not flag a change that happened before the period', () => {
        const note = resolveTrackingModeNote({ history, from: '2026-12-11', to: '2026-12-23' });
        expect(note?.changedInPeriod).toBe(false);
    });

    it('returns null without history', () => {
        expect(resolveTrackingModeNote({ history: undefined, from: 'a', to: 'b' })).toBeNull();
    });
});

describe('buildStatsTypeNames', () => {
    it('upper-cases the keys so an enum value finds its label and drops non-text entries', () => {
        const names = buildStatsTypeNames({
            accommodation: { country_house: 'Casa de campo', nested: { a: 1 } },
            venue: { RESTAURANT: 'Restaurante' },
            experience: { KAYAK_RENTAL: 'Alquiler de kayak' }
        });
        expect(names.accommodation).toEqual({ COUNTRY_HOUSE: 'Casa de campo' });
        expect(names.venue.RESTAURANT).toBe('Restaurante');
        expect(names.experience.KAYAK_RENTAL).toBe('Alquiler de kayak');
    });
});
