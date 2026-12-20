/**
 * Pure helpers of the group and birthday extensions (HOS-2277, HOS-2278).
 */
import { describe, expect, it } from 'vitest';
import {
    buildBirthdaySnapshot,
    checkGroupName,
    evaluateBirthday,
    generateGroupInviteToken,
    isGroupPartySize,
    isInviteTokenShape,
    memberCapacityOf,
    weekdayOfCalendarDate
} from '../../../src/services/venue-reservation/venue-reservation-extras';
import { benefitRow, SATURDAY, TUESDAY } from './group-harness';

describe('checkGroupName', () => {
    it('trims and accepts 3 to 80 characters', () => {
        expect(checkGroupName({ value: '  Despedida de Sofi  ' })).toEqual({
            ok: true,
            name: 'Despedida de Sofi'
        });
        expect(checkGroupName({ value: 'abc' }).ok).toBe(true);
        expect(checkGroupName({ value: 'a'.repeat(80) }).ok).toBe(true);
    });

    it('rejects too short, too long and non-strings', () => {
        expect(checkGroupName({ value: 'ab' }).ok).toBe(false);
        expect(checkGroupName({ value: '  ab  ' }).ok).toBe(false);
        expect(checkGroupName({ value: 'a'.repeat(81) }).ok).toBe(false);
        expect(checkGroupName({ value: 42 }).ok).toBe(false);
    });

    it.each([
        'mirá https://evil.example/x',
        'http://a.io',
        'www.promo.com',
        'entrá a promo.com ya',
        'cumple.com.ar/fiesta'
    ])('rejects a name that carries a link: %s', (value) => {
        expect(checkGroupName({ value }).ok).toBe(false);
    });
});

describe('group sizing', () => {
    it('a group is 2 people or more', () => {
        expect(isGroupPartySize({ partySize: 1 })).toBe(false);
        expect(isGroupPartySize({ partySize: 2 })).toBe(true);
    });

    it('the organizer counts inside the party: a group of 6 takes 5 members', () => {
        expect(memberCapacityOf({ partySize: 6 })).toBe(5);
        expect(memberCapacityOf({ partySize: 3 })).toBe(2);
        expect(memberCapacityOf({ partySize: 1 })).toBe(0);
    });
});

describe('invite token', () => {
    it('is 32 hex characters (128 bits) and random', () => {
        const a = generateGroupInviteToken();
        const b = generateGroupInviteToken();
        expect(a).toMatch(/^[0-9a-f]{32}$/);
        expect(a).not.toBe(b);
        expect(isInviteTokenShape({ value: a })).toBe(true);
    });

    it('rejects anything that is not 32 lowercase hex characters', () => {
        for (const value of ['', 'abc', 'g'.repeat(32), 'A'.repeat(32), 'a'.repeat(33)]) {
            expect(isInviteTokenShape({ value })).toBe(false);
        }
    });
});

describe('weekdayOfCalendarDate', () => {
    it('reads the weekday of the calendar date, 0 = Sunday', () => {
        expect(weekdayOfCalendarDate({ date: '2026-12-20' })).toBe(0);
        expect(weekdayOfCalendarDate({ date: TUESDAY })).toBe(2);
        expect(weekdayOfCalendarDate({ date: SATURDAY })).toBe(6);
    });
});

describe('evaluateBirthday', () => {
    const ask = (
        benefit: ReturnType<typeof benefitRow> | null,
        partySize: number,
        date = SATURDAY
    ) => evaluateBirthday({ benefit, partySize, date });

    it('refuses a missing, inactive or deleted benefit as BIRTHDAY_NOT_AVAILABLE', () => {
        expect(ask(null, 4)).toEqual({ ok: false, reason: 'BIRTHDAY_NOT_AVAILABLE' });
        expect(ask(benefitRow({ isActive: false }), 4)).toEqual({
            ok: false,
            reason: 'BIRTHDAY_NOT_AVAILABLE'
        });
        expect(ask(benefitRow({ deletedAt: new Date() }), 4)).toEqual({
            ok: false,
            reason: 'BIRTHDAY_NOT_AVAILABLE'
        });
    });

    it('refuses a party below the minimum as BIRTHDAY_MIN_PARTY', () => {
        expect(ask(benefitRow({ minPartySize: 6 }), 4)).toEqual({
            ok: false,
            reason: 'BIRTHDAY_MIN_PARTY'
        });
        expect(ask(benefitRow({ minPartySize: 6 }), 6).ok).toBe(true);
    });

    it('refuses a weekday outside validWeekdays as BIRTHDAY_DAY_NOT_VALID', () => {
        const friSat = benefitRow({ validWeekdays: [5, 6] });
        expect(ask(friSat, 4, TUESDAY)).toEqual({ ok: false, reason: 'BIRTHDAY_DAY_NOT_VALID' });
        expect(ask(friSat, 4, SATURDAY).ok).toBe(true);
    });

    it('judges the minimum party before the weekday', () => {
        const strict = benefitRow({ minPartySize: 6, validWeekdays: [5, 6] });
        expect(ask(strict, 2, TUESDAY)).toEqual({ ok: false, reason: 'BIRTHDAY_MIN_PARTY' });
    });

    it('accepts any day and any size when the benefit sets no condition', () => {
        const result = ask(benefitRow(), 1, TUESDAY);
        expect(result.ok).toBe(true);
    });

    it('returns the benefit id and a snapshot of its text', () => {
        const result = ask(benefitRow({ requiresId: true }), 4);
        expect(result).toMatchObject({
            ok: true,
            benefitId: '99999999-9999-4999-8999-999999999999',
            snapshot: { requiresId: true, titleI18n: { es: 'Postre gratis' } }
        });
    });
});

describe('buildBirthdaySnapshot', () => {
    it('is a copy: editing the benefit text afterwards leaves it untouched', () => {
        // Arrange
        const benefit = benefitRow();
        const snapshot = buildBirthdaySnapshot({ benefit });

        // Act
        benefit.titleI18n.es = 'Otro premio';

        // Assert
        expect(snapshot.titleI18n.es).toBe('Postre gratis');
        expect(Object.keys(snapshot).sort()).toEqual([
            'descriptionI18n',
            'requiresId',
            'titleI18n'
        ]);
    });
});
