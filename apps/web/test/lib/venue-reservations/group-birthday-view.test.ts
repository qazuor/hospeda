/**
 * @file group-birthday-view.test.ts
 * @description Pure rules of named groups and the birthday benefit (HOS-2277/2278):
 * the fail-closed parse of the public sign, the local condition warnings, the join
 * outcomes, the leave cutoff and the benefit form model.
 */

import { VenueBirthdayBenefitBodySchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    birthdayConditionIssues,
    parseBirthdayBenefit,
    weekdayOfServiceDate
} from '@/lib/venue-reservations/birthday-benefit';
import {
    BENEFIT_LIMITS,
    EMPTY_BENEFIT_DRAFT,
    toBenefitBody,
    toggleWeekday,
    validateBenefitDraft
} from '@/lib/venue-reservations/birthday-form';
import {
    canMemberLeave,
    groupInviteUrl,
    hasOpenInvite,
    joinOutcomeOf,
    memberNames
} from '@/lib/venue-reservations/group-view';

describe('parseBirthdayBenefit', () => {
    it('reads a well-formed sign in the page locale', () => {
        const raw = {
            title: { es: 'Torta gratis', en: 'Free cake', pt: 'Bolo gratis' },
            description: { es: 'Para el cumpleañero', en: 'For you', pt: 'Para voce' },
            minPartySize: 6,
            requiresId: true,
            validWeekdays: [5, 6]
        };
        const result = parseBirthdayBenefit({ raw, locale: 'en' });
        expect(result).toEqual({
            title: 'Free cake',
            description: 'For you',
            minPartySize: 6,
            requiresId: true,
            validWeekdays: [5, 6]
        });
    });

    it('falls back to Spanish when the locale text is empty', () => {
        const raw = {
            title: { es: 'Torta', en: '', pt: '' },
            description: { es: 'x', en: '', pt: '' }
        };
        expect(parseBirthdayBenefit({ raw, locale: 'pt' })?.title).toBe('Torta');
    });

    it.each([
        [null],
        [undefined],
        ['x'],
        [{}],
        [{ title: { es: '  ', en: '', pt: '' } }]
    ])('is closed for a malformed value %#', (raw) => {
        expect(parseBirthdayBenefit({ raw, locale: 'es' })).toBeNull();
    });

    it('drops an out-of-range weekday list and a bad minimum party', () => {
        const raw = {
            title: { es: 'T', en: '', pt: '' },
            description: {},
            minPartySize: 1,
            validWeekdays: [9]
        };
        const result = parseBirthdayBenefit({ raw, locale: 'es' });
        expect(result?.minPartySize).toBeNull();
        expect(result?.validWeekdays).toBeNull();
    });
});

describe('birthdayConditionIssues', () => {
    const benefit = { minPartySize: 6, validWeekdays: [5, 6] as readonly number[] };

    it('reads the weekday of a calendar date without a timezone shift', () => {
        expect(weekdayOfServiceDate({ date: '2026-12-25' })).toBe(5);
        expect(weekdayOfServiceDate({ date: 'nope' })).toBeNull();
    });

    it('warns about a small party and a day outside the list', () => {
        const issues = birthdayConditionIssues({ benefit, partySize: 3, date: '2026-12-21' });
        expect(issues).toEqual(['min_party', 'day_not_valid']);
    });

    it('is quiet when both conditions are met, or when nothing is typed yet', () => {
        expect(birthdayConditionIssues({ benefit, partySize: 6, date: '2026-12-25' })).toEqual([]);
        expect(birthdayConditionIssues({ benefit, partySize: 0, date: '' })).toEqual([]);
    });
});

describe('group view rules', () => {
    it('maps join failures to a single state each', () => {
        expect(joinOutcomeOf({ error: { status: 401 } })).toBe('needs_sign_in');
        expect(joinOutcomeOf({ error: { status: 404 } })).toBe('unavailable');
        expect(joinOutcomeOf({ error: { status: 409, reason: 'GROUP_FULL' } })).toBe('full');
        expect(
            joinOutcomeOf({ error: { status: 409, details: { reason: 'ALREADY_MEMBER' } } })
        ).toBe('already_member');
        expect(joinOutcomeOf({ error: { status: 500 } })).toBe('error');
    });

    it('lets a member leave only a confirmed membership up to 2 hours before', () => {
        const now = new Date('2026-12-24T12:00:00-03:00');
        const base = { status: 'CONFIRMED' as const, date: '2026-12-24', time: '23:00' };
        expect(canMemberLeave({ membership: base, now })).toBe(true);
        expect(canMemberLeave({ membership: { ...base, time: '13:00' }, now })).toBe(false);
        expect(canMemberLeave({ membership: { ...base, status: 'LEFT' }, now })).toBe(false);
    });

    it('builds a language-neutral invite url and detects an open link', () => {
        expect(groupInviteUrl({ origin: 'https://x.test/', token: 'abc' })).toBe(
            'https://x.test/grupo/abc/'
        );
        expect(hasOpenInvite({ group: { inviteToken: 'abc', linkClosed: false } })).toBe(true);
        expect(hasOpenInvite({ group: { inviteToken: 'abc', linkClosed: true } })).toBe(false);
        expect(hasOpenInvite({ group: { inviteToken: null, linkClosed: false } })).toBe(false);
        expect(hasOpenInvite({ group: null })).toBe(false);
    });

    it('lists member names and skips anonymized ones', () => {
        expect(memberNames({ members: [{ displayName: 'Ana' }, { displayName: null }] })).toEqual([
            'Ana'
        ]);
    });
});

describe('benefit form model', () => {
    const valid = {
        ...EMPTY_BENEFIT_DRAFT,
        titleI18n: { es: 'Torta', en: '', pt: '' },
        descriptionI18n: { es: 'Gratis', en: '', pt: '' }
    };

    it('accepts a Spanish-only draft and rejects an empty one', () => {
        expect(validateBenefitDraft({ draft: valid })).toEqual([]);
        expect(validateBenefitDraft({ draft: EMPTY_BENEFIT_DRAFT })).toEqual([
            'title_required',
            'description_required'
        ]);
    });

    it('enforces the 300 character ceiling on every language', () => {
        const long = 'x'.repeat(BENEFIT_LIMITS.description + 1);
        const draft = { ...valid, descriptionI18n: { es: 'ok', en: long, pt: '' } };
        expect(validateBenefitDraft({ draft })).toContain('too_long');
    });

    it('checks the minimum party and the weekday list', () => {
        expect(validateBenefitDraft({ draft: { ...valid, minPartySize: 1 } })).toContain(
            'min_party_range'
        );
        expect(validateBenefitDraft({ draft: { ...valid, validWeekdays: [] } })).toContain(
            'weekdays_empty'
        );
    });

    it('toggles weekdays and collapses a full week to "every day"', () => {
        expect(toggleWeekday({ current: null, day: 0 })).toEqual([1, 2, 3, 4, 5, 6]);
        expect(toggleWeekday({ current: [1, 2, 3, 4, 5, 6], day: 0 })).toBeNull();
        expect(toggleWeekday({ current: [3], day: 3 })).toEqual([]);
    });

    it('trims texts for the body', () => {
        const body = toBenefitBody({
            draft: { ...valid, titleI18n: { es: '  Torta ', en: '', pt: '' } }
        });
        expect(body.titleI18n.es).toBe('Torta');
    });

    it('sends only the body keys when the draft carries response extras', () => {
        // Arrange: a draft as it came from the GET response (venueId and audit keys).
        const fromResponse = {
            ...valid,
            titleI18n: { es: 'Torta', en: '', pt: '' },
            descriptionI18n: { es: 'Gratis', en: '', pt: '' },
            venueId: '7f0f5d0e-3b0a-4a52-9a55-0a2f3a1c9d11',
            id: 'c1a1b6b2-6a2f-4a55-8a1b-2f9f1a7b3c22',
            createdAt: '2026-12-01T00:00:00.000Z'
        };

        // Act
        const body = toBenefitBody({ draft: fromResponse });

        // Assert: exactly the strict schema keys, and empty optional locales are accepted.
        expect(Object.keys(body).sort()).toEqual(
            Object.keys(VenueBirthdayBenefitBodySchema.shape).sort()
        );
        expect(VenueBirthdayBenefitBodySchema.safeParse(body).success).toBe(true);
    });
});
