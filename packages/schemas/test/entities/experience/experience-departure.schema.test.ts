/**
 * HOS-3195: creating a departure dated on a day that already passed (Argentina
 * calendar) is a validation error; today and the future still pass, and a patch
 * or a stored past row is untouched.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ExperienceDepartureCreateSchema,
    ExperienceDeparturePatchSchema,
    ExperienceDepartureSchema
} from '../../../src/index.js';

const NOW = new Date('2026-12-22T15:00:00.000Z');

describe('ExperienceDepartureCreateSchema startsAt', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
    });
    afterEach(() => vi.useRealTimers());

    it('rejects a departure on a past day with the i18n key', () => {
        const result = ExperienceDepartureCreateSchema.safeParse({
            startsAt: '2026-12-20T18:00:00.000Z'
        });
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.message).toBe(
            'zodError.experience.departure.startsAt.past'
        );
    });

    it('reads the day in Argentina time: 01:00 UTC today is still yesterday there, so it is past', () => {
        // 2026-12-23T01:00Z is 22:00 on the 22nd in Buenos Aires: today, accepted.
        expect(
            ExperienceDepartureCreateSchema.safeParse({ startsAt: '2026-12-23T01:00:00.000Z' })
                .success
        ).toBe(true);
        // 2026-12-22T01:00Z is 22:00 on the 21st in Buenos Aires: yesterday, refused.
        expect(
            ExperienceDepartureCreateSchema.safeParse({ startsAt: '2026-12-22T01:00:00.000Z' })
                .success
        ).toBe(false);
    });

    it.each([
        ['garbage'],
        ['2026-13-45T00:00:00Z'],
        ['']
    ])('reports an unparseable startsAt %j as a failed parse and never throws', (startsAt) => {
        expect(() => ExperienceDepartureCreateSchema.safeParse({ startsAt })).not.toThrow();
        expect(ExperienceDepartureCreateSchema.safeParse({ startsAt }).success).toBe(false);
    });

    it('accepts later today and the future', () => {
        expect(
            ExperienceDepartureCreateSchema.safeParse({ startsAt: '2026-12-22T21:00:00.000Z' })
                .success
        ).toBe(true);
        expect(
            ExperienceDepartureCreateSchema.safeParse({ startsAt: '2027-03-01T18:00:00.000Z' })
                .success
        ).toBe(true);
    });

    it('does not apply to a patch nor to the stored shape (past outings stay editable and listable)', () => {
        expect(
            ExperienceDeparturePatchSchema.safeParse({ startsAt: '2026-12-01T18:00:00.000Z' })
                .success
        ).toBe(true);
        expect(
            ExperienceDepartureSchema.safeParse({
                id: '13000000-0000-4000-8000-000000000001',
                startsAt: '2026-12-01T18:00:00.000Z',
                capacity: null,
                status: 'SCHEDULED',
                notes: null,
                guideId: null
            }).success
        ).toBe(true);
    });
});
