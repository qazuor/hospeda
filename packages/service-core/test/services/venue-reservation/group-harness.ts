/**
 * Shared arrangement of the group (HOS-2277) and birthday (HOS-2278) service
 * tests: one venue, one owner, in-memory models and builders of the three
 * services over them.
 */
import {
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    VenueReservationStatusEnum as S,
    type VenueBirthdayBenefit,
    type VenueReservation,
    type VenueReservationSetting
} from '@repo/schemas';
import { VenueBirthdayBenefitService } from '../../../src/services/venue-reservation/venue-birthday-benefit.service';
import { VenueGroupService } from '../../../src/services/venue-reservation/venue-group.service';
import { VenueReservationService } from '../../../src/services/venue-reservation/venue-reservation.service';
import type { Actor } from '../../../src/types';
import {
    FakeBenefitModel,
    FakeMemberModel,
    FakeReservationModel,
    FakeSettingModel,
    runInFakeTransaction
} from './fakes';

export const VENUE_ID = '11111111-1111-4111-8111-111111111111';
export const OWNER_ID = '22222222-2222-4222-8222-222222222222';
export const ORGANIZER_ID = '33333333-3333-4333-8333-333333333333';
export const NOW = new Date('2026-12-20T15:00:00Z');
/** A Saturday (weekday 6). */
export const SATURDAY = '2026-12-26';
/** A Tuesday (weekday 2). */
export const TUESDAY = '2026-12-22';

export const owner: Actor = {
    id: OWNER_ID,
    roles: [RoleEnum.HOST],
    permissions: [PermissionEnum.VENUE_EDIT_OWN]
};
export const stranger: Actor = {
    id: '55555555-5555-4555-8555-555555555555',
    roles: [RoleEnum.HOST],
    permissions: [PermissionEnum.VENUE_EDIT_OWN]
};
export const person = (id: string, name = 'Persona'): Actor => ({
    id,
    roles: [RoleEnum.USER],
    permissions: [],
    emailVerified: true,
    name
});
export const organizer = person(ORGANIZER_ID, 'Sofi');
export const userId = (n: number) => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`;

export const yes = async () => true;
export const no = async () => false;

/** A fully valid stored benefit (what a venue has configured). */
export function benefitRow(over: Partial<VenueBirthdayBenefit> = {}): VenueBirthdayBenefit {
    return {
        id: '99999999-9999-4999-8999-999999999999',
        venueId: VENUE_ID,
        isActive: true,
        titleI18n: { es: 'Postre gratis', en: 'Free dessert', pt: 'Sobremesa gratis' },
        descriptionI18n: {
            es: 'Para el cumpleañero',
            en: 'For the guest',
            pt: 'Para o aniversariante'
        },
        minPartySize: null,
        requiresId: false,
        validWeekdays: null,
        deletedAt: null,
        ...over
    } as VenueBirthdayBenefit;
}

export interface Harness {
    readonly settings: Map<string, VenueReservationSetting>;
    readonly reservations: FakeReservationModel;
    readonly members: FakeMemberModel;
    readonly benefits: FakeBenefitModel;
    readonly venue: { publicationStatus: string; deleted: boolean };
    reservationService(now?: Date): VenueReservationService;
    groupService(now?: Date): VenueGroupService;
    benefitService(): VenueBirthdayBenefitService;
    setSetting(over?: Partial<VenueReservationSetting>): void;
    /** Seeds a CONFIRMED group reservation of the organizer, link open. */
    seedGroup(over?: Record<string, unknown>): Promise<VenueReservation>;
}

/** Builds a fresh in-memory world. */
export function makeHarness(): Harness {
    const settings = new Map<string, VenueReservationSetting>();
    const reservations = new FakeReservationModel(settings);
    const venue = { publicationStatus: PublicationStatusEnum.PUBLISHED as string, deleted: false };
    const venueModel = {
        findById: async (id: string) =>
            id === VENUE_ID
                ? {
                      id: VENUE_ID,
                      name: 'Parrilla Don José',
                      slug: 'parrilla-don-jose',
                      ownerId: OWNER_ID,
                      businessLines: ['food'],
                      openingHours: null,
                      publicationStatus: venue.publicationStatus,
                      deletedAt: venue.deleted ? new Date() : null
                  }
                : null,
        findByIds: async (ids: readonly string[]) =>
            ids.includes(VENUE_ID)
                ? [
                      {
                          id: VENUE_ID,
                          name: 'Parrilla Don José',
                          slug: 'parrilla-don-jose',
                          ownerId: OWNER_ID
                      }
                  ]
                : []
    };
    const members = new FakeMemberModel(reservations, (id) =>
        id === VENUE_ID ? { name: 'Parrilla Don José', slug: 'parrilla-don-jose' } : null
    );
    const benefits = new FakeBenefitModel();
    let codeSeq = 0;
    const harness: Harness = {
        settings,
        reservations,
        members,
        benefits,
        venue,
        reservationService: (now = NOW) =>
            new VenueReservationService({
                reservationModel: reservations as never,
                settingModel: new FakeSettingModel(settings) as never,
                venueModel: venueModel as never,
                memberModel: members as never,
                benefitModel: benefits as never,
                runInTransaction: runInFakeTransaction,
                now: () => now,
                newShortCode: () => `CODE${String(++codeSeq).padStart(4, '0')}`
            }),
        groupService: (now = NOW) =>
            new VenueGroupService({
                reservationModel: reservations as never,
                memberModel: members as never,
                venueModel: venueModel as never,
                runInTransaction: runInFakeTransaction,
                now: () => now
            }),
        benefitService: () =>
            new VenueBirthdayBenefitService({
                benefitModel: benefits as never,
                venueModel: venueModel as never
            }),
        setSetting: (over = {}) => {
            settings.set(VENUE_ID, {
                id: 'setting-1',
                venueId: VENUE_ID,
                totalCapacity: 100,
                isEnabled: true,
                allowsGroups: true,
                deletedAt: null,
                ...over
            } as unknown as VenueReservationSetting);
        },
        seedGroup: (over = {}) =>
            reservations.create({
                venueId: VENUE_ID,
                userId: ORGANIZER_ID,
                kind: 'TABLE',
                reservationDate: SATURDAY,
                reservationTime: '21:00:00',
                partySize: 6,
                status: S.CONFIRMED,
                contactName: 'Sofi',
                contactPhone: '+5493442123456',
                note: null,
                shortCode: `SEED${Math.floor(Math.random() * 9000 + 1000)}`,
                requestedAt: NOW,
                expiresAt: new Date('2026-12-21T15:00:00Z'),
                groupName: 'Despedida de Sofi',
                groupInviteToken: 'a'.repeat(32),
                ...over
            } as never)
    };
    harness.setSetting();
    return harness;
}

/** A valid request body. */
export const requestBody = (over: Record<string, unknown> = {}) => ({
    venueId: VENUE_ID,
    kind: 'TABLE',
    date: SATURDAY,
    time: '21:00',
    partySize: 4,
    phone: '+54 9 3442 123456',
    ...over
});
