/**
 * Schemas of named groups (HOS-2277) and the birthday benefit (HOS-2278): the
 * request body additions, the benefit body limits, weekday validation, the member
 * enum and the views that must never carry another member's identity.
 */
import { describe, expect, it } from 'vitest';
import {
    VENUE_RESERVATION_REASONS,
    VenueBirthdayBenefitBodySchema,
    VenueBirthdayBenefitPublicSchema,
    VenueGroupInviteViewSchema,
    VenueReservationGuestViewSchema,
    VenueReservationMemberStatusEnum,
    VenueReservationMemberViewSchema,
    VenueReservationOwnerViewSchema,
    VenueReservationRequestBodySchema,
    VenueReservationSettingsBodySchema
} from '../../../src/index';

const VENUE_ID = '11111111-1111-4111-8111-111111111111';

const request = (over: Record<string, unknown> = {}) => ({
    venueId: VENUE_ID,
    kind: 'TABLE',
    date: '2026-12-26',
    time: '21:00',
    partySize: 6,
    phone: '+54 9 3442 12-3456',
    ...over
});

const text = (es: string, en = '', pt = '') => ({ es, en, pt });

const benefit = (over: Record<string, unknown> = {}) => ({
    titleI18n: text('Festejá tu cumple acá', 'Celebrate here', 'Comemore aqui'),
    descriptionI18n: text('Postre de cortesía', 'Free dessert', 'Sobremesa grátis'),
    ...over
});

describe('request body: groupName and isBirthday (HOS-2277, HOS-2278)', () => {
    it('trims the group name and keeps the birthday flag', () => {
        // Arrange / Act
        const parsed = VenueReservationRequestBodySchema.parse(
            request({ groupName: '  Despedida de Sofi  ', isBirthday: true })
        );

        // Assert
        expect(parsed.groupName).toBe('Despedida de Sofi');
        expect(parsed.isBirthday).toBe(true);
    });

    it('still accepts a body with neither field', () => {
        expect(VenueReservationRequestBodySchema.safeParse(request()).success).toBe(true);
    });

    it.each([
        ['too short', 'ab'],
        ['too short once trimmed', '  ab  '],
        ['too long', 'x'.repeat(81)],
        ['a scheme URL', 'Mirá https://evil.example/x'],
        ['a www link', 'www.evil.example'],
        ['a bare domain', 'evil.com'],
        ['a bare domain with a path', 'mirá evil.com/promo']
    ])('rejects a group name that is %s', (_label, groupName) => {
        const result = VenueReservationRequestBodySchema.safeParse(request({ groupName }));
        expect(result.success).toBe(false);
    });

    it('accepts 3 and 80 characters and a name with a dot followed by a space', () => {
        expect(
            VenueReservationRequestBodySchema.safeParse(request({ groupName: 'Los 3' })).success
        ).toBe(true);
        expect(
            VenueReservationRequestBodySchema.safeParse(request({ groupName: 'x'.repeat(80) }))
                .success
        ).toBe(true);
        expect(
            VenueReservationRequestBodySchema.safeParse(request({ groupName: 'Hola. Vamos todos' }))
                .success
        ).toBe(true);
    });

    it('reports the noUrl key for a link and the invalid key for a bad length', () => {
        const link = VenueReservationRequestBodySchema.safeParse(
            request({ groupName: 'https://evil.example' })
        );
        const short = VenueReservationRequestBodySchema.safeParse(request({ groupName: 'ab' }));
        expect(JSON.stringify(link.error?.issues)).toContain(
            'zodError.venueReservation.groupName.noUrl'
        );
        expect(JSON.stringify(short.error?.issues)).toContain(
            'zodError.venueReservation.groupName.invalid'
        );
    });

    it('rejects a non-boolean birthday flag', () => {
        expect(
            VenueReservationRequestBodySchema.safeParse(request({ isBirthday: 'yes' })).success
        ).toBe(false);
    });
});

describe('settings body: allowsGroups', () => {
    it('is optional and boolean', () => {
        expect(
            VenueReservationSettingsBodySchema.parse({ totalCapacity: 40 }).allowsGroups
        ).toBeUndefined();
        expect(
            VenueReservationSettingsBodySchema.parse({ totalCapacity: 40, allowsGroups: true })
                .allowsGroups
        ).toBe(true);
        expect(
            VenueReservationSettingsBodySchema.safeParse({ totalCapacity: 40, allowsGroups: 'x' })
                .success
        ).toBe(false);
    });
});

describe('VenueBirthdayBenefitBodySchema', () => {
    it('applies the defaults of a minimal body', () => {
        const parsed = VenueBirthdayBenefitBodySchema.parse(benefit());
        expect(parsed).toMatchObject({
            minPartySize: null,
            requiresId: false,
            validWeekdays: null,
            isActive: true
        });
    });

    it('accepts a description of exactly 300 characters per language and refuses 301', () => {
        const ok = 'x'.repeat(300);
        const tooLong = 'x'.repeat(301);
        expect(
            VenueBirthdayBenefitBodySchema.safeParse(benefit({ descriptionI18n: text(ok, ok, ok) }))
                .success
        ).toBe(true);
        for (const lang of ['es', 'en', 'pt'] as const) {
            const body = benefit({ descriptionI18n: { ...text('a'), [lang]: tooLong } });
            expect(VenueBirthdayBenefitBodySchema.safeParse(body).success).toBe(false);
        }
    });

    it('limits the title to 80 characters per language and requires the Spanish one', () => {
        expect(
            VenueBirthdayBenefitBodySchema.safeParse(benefit({ titleI18n: text('x'.repeat(81)) }))
                .success
        ).toBe(false);
        expect(
            VenueBirthdayBenefitBodySchema.safeParse(benefit({ titleI18n: text('  ') })).success
        ).toBe(false);
    });

    it.each([
        [1, false],
        [2, true],
        [50, true],
        [51, false],
        [2.5, false],
        [null, true]
    ])('minPartySize %s is valid: %s', (minPartySize, valid) => {
        expect(VenueBirthdayBenefitBodySchema.safeParse(benefit({ minPartySize })).success).toBe(
            valid
        );
    });

    it.each([
        [[0, 6], true],
        [[0, 1, 2, 3, 4, 5, 6], true],
        [null, true],
        [[], false],
        [[7], false],
        [[-1], false],
        [[1, 1], false],
        [[1.5], false],
        [[0, 1, 2, 3, 4, 5, 6, 0], false]
    ])('validWeekdays %j is valid: %s', (validWeekdays, valid) => {
        expect(VenueBirthdayBenefitBodySchema.safeParse(benefit({ validWeekdays })).success).toBe(
            valid
        );
    });

    it('rejects an injected key such as venueId', () => {
        expect(
            VenueBirthdayBenefitBodySchema.safeParse(benefit({ venueId: VENUE_ID })).success
        ).toBe(false);
    });
});

describe('public benefit projection', () => {
    it('carries only the sign: no venue id, no audit, no isActive', () => {
        const keys = Object.keys(VenueBirthdayBenefitPublicSchema.shape).sort();
        expect(keys).toEqual(
            ['description', 'minPartySize', 'requiresId', 'title', 'validWeekdays'].sort()
        );
    });
});

describe('views never leak a member identity (AC-11)', () => {
    it('the invite view is exactly { groupName, venueName, date, time, full }', () => {
        expect(Object.keys(VenueGroupInviteViewSchema.shape).sort()).toEqual(
            ['date', 'full', 'groupName', 'time', 'venueName'].sort()
        );
    });

    it('the member view is exactly { id, groupName, venueName, venueSlug, date, time, status }', () => {
        expect(Object.keys(VenueReservationMemberViewSchema.shape).sort()).toEqual(
            ['date', 'groupName', 'id', 'status', 'time', 'venueName', 'venueSlug'].sort()
        );
    });

    it('the owner panel group declares counts only, no member field', () => {
        const group = VenueReservationOwnerViewSchema.shape.group.unwrap();
        expect(Object.keys(group.shape).sort()).toEqual(['confirmed', 'name', 'size']);
    });

    it('the organizer view lists member display names and nothing else per member', () => {
        const group = VenueReservationGuestViewSchema.shape.group.unwrap();
        expect(Object.keys(group.shape).sort()).toEqual([
            'inviteToken',
            'linkClosed',
            'members',
            'name'
        ]);
        const member = group.shape.members.element;
        expect(Object.keys(member.shape)).toEqual(['displayName']);
    });
});

describe('enums and reasons', () => {
    it('the member status has no CHECKED_IN (no pass of their own)', () => {
        expect(Object.values(VenueReservationMemberStatusEnum).sort()).toEqual([
            'CANCELLED_BY_ORGANIZER',
            'CANCELLED_BY_VENUE',
            'CONFIRMED',
            'LEFT'
        ]);
    });

    it('declares the seven new stable reasons', () => {
        expect(VENUE_RESERVATION_REASONS).toMatchObject({
            GROUPS_NOT_ALLOWED: 'GROUPS_NOT_ALLOWED',
            GROUP_FULL: 'GROUP_FULL',
            ALREADY_MEMBER: 'ALREADY_MEMBER',
            GROUP_CLOSED: 'GROUP_CLOSED',
            BIRTHDAY_NOT_AVAILABLE: 'BIRTHDAY_NOT_AVAILABLE',
            BIRTHDAY_MIN_PARTY: 'BIRTHDAY_MIN_PARTY',
            BIRTHDAY_DAY_NOT_VALID: 'BIRTHDAY_DAY_NOT_VALID'
        });
    });
});
