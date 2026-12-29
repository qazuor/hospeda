/**
 * What the API layer relies on from `VenueReservationService` (HOS-2275, T-4/T-5):
 * the owner plan hook of the public availability, the delete guard's counter and
 * the views each transition returns.
 */
import {
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    VenueReservationStatusEnum as S,
    type VenueReservationSetting
} from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueReservationService } from '../../../src/services/venue-reservation/venue-reservation.service';
import type { Actor } from '../../../src/types';
import { FakeReservationModel, FakeSettingModel, runInFakeTransaction } from './fakes';

vi.mock('../../../src/services/listing/listing-revalidation', () => ({
    scheduleListingMediaRevalidation: vi.fn(async () => undefined)
}));

const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const GUEST_ID = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-12-20T15:00:00Z');

const owner: Actor = {
    id: OWNER_ID,
    roles: [RoleEnum.HOST],
    permissions: [PermissionEnum.VENUE_EDIT_OWN]
};

let settings: Map<string, VenueReservationSetting>;
let reservations: FakeReservationModel;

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
                  publicationStatus: PublicationStatusEnum.PUBLISHED,
                  deletedAt: null
              }
            : null,
    findByIds: async () => []
};

const service = () =>
    new VenueReservationService({
        reservationModel: reservations as never,
        settingModel: new FakeSettingModel(settings) as never,
        venueModel: venueModel as never,
        runInTransaction: runInFakeTransaction,
        now: () => NOW
    });

const seed = (over: Record<string, unknown> = {}) =>
    reservations.create({
        venueId: VENUE_ID,
        userId: GUEST_ID,
        kind: 'TABLE',
        reservationDate: '2026-12-26',
        reservationTime: '21:00:00',
        partySize: 4,
        status: S.REQUESTED,
        contactName: 'Lucía',
        contactPhone: '+5493442123456',
        note: null,
        shortCode: 'ABCD1234',
        requestedAt: NOW,
        expiresAt: new Date('2026-12-21T15:00:00Z'),
        ...over
    } as never);

beforeEach(() => {
    settings = new Map();
    reservations = new FakeReservationModel(settings);
    settings.set(VENUE_ID, {
        id: 'setting-1',
        venueId: VENUE_ID,
        totalCapacity: 10,
        isEnabled: true,
        deletedAt: null
    } as unknown as VenueReservationSetting);
});

describe('availability with the owner plan hook', () => {
    it('answers available false, without reading the night, when the owner is not entitled', async () => {
        // Arrange
        const isOwnerEntitled = vi.fn(async () => false);

        // Act
        const result = await service().availability({
            venueId: VENUE_ID,
            date: '2026-12-26',
            partySize: 2,
            isOwnerEntitled
        });

        // Assert
        expect(result.data).toEqual({ date: '2026-12-26', available: false });
        expect(isOwnerEntitled).toHaveBeenCalledWith({ ownerId: OWNER_ID });
    });

    it('answers by the night when the owner is entitled, and without the hook as before', async () => {
        // Act
        const entitled = await service().availability({
            venueId: VENUE_ID,
            date: '2026-12-26',
            partySize: 2,
            isOwnerEntitled: async () => true
        });
        const noHook = await service().availability({
            venueId: VENUE_ID,
            date: '2026-12-26',
            partySize: 2
        });

        // Assert
        expect(entitled.data?.available).toBe(true);
        expect(noHook.data?.available).toBe(true);
    });
});

describe('hasConfirmedReservations (the delete guard)', () => {
    it('is true only for a CONFIRMED reservation', async () => {
        // Arrange
        await seed({ status: S.REQUESTED, shortCode: 'AAAA1111' });
        await seed({ status: S.CANCELLED_BY_VENUE, shortCode: 'BBBB2222' });
        const none = await service().hasConfirmedReservations({ venueId: VENUE_ID });
        await seed({ status: S.CONFIRMED, shortCode: 'CCCC3333' });

        // Act
        const some = await service().hasConfirmedReservations({ venueId: VENUE_ID });

        // Assert
        expect(none.data).toEqual({ hasConfirmed: false });
        expect(some.data).toEqual({ hasConfirmed: true });
    });
});

describe('views returned to the routes', () => {
    it('an owner transition returns the panel view with the previous no-shows, without this one', async () => {
        // Arrange
        await seed({ status: S.NO_SHOW, reservationDate: '2026-12-01', shortCode: 'OLD00001' });
        const row = await seed({ status: S.CONFIRMED, shortCode: 'NEW00001' });

        // Act
        const result = await service().markNoShow({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: row.id
        });

        // Assert
        expect(result.data?.ownerView).toMatchObject({
            id: row.id,
            status: S.NO_SHOW,
            noShowCount: 1
        });
        expect(Object.keys(result.data?.ownerView ?? {})).not.toContain('userId');
        expect(JSON.stringify(result.data?.ownerView)).not.toMatch(/email/i);
    });

    it('a guest cancel returns the guest view with the venue name', async () => {
        // Arrange
        const row = await seed({ status: S.CONFIRMED });
        const guest: Actor = {
            id: GUEST_ID,
            roles: [RoleEnum.USER],
            permissions: [],
            emailVerified: true
        };

        // Act
        const result = await service().cancelByGuest({ actor: guest, reservationId: row.id });

        // Assert
        expect(result.data?.guestView).toMatchObject({
            id: row.id,
            status: S.CANCELLED_BY_GUEST,
            venueName: 'Parrilla Don José',
            venueSlug: 'parrilla-don-jose'
        });
    });
});

describe('configureCapacity', () => {
    it('still saves the capacity when the public page cannot be revalidated', async () => {
        // Arrange
        const { scheduleListingMediaRevalidation } = await import(
            '../../../src/services/listing/listing-revalidation'
        );
        vi.mocked(scheduleListingMediaRevalidation).mockClear();

        // Act
        const result = await service().configureCapacity({
            actor: owner,
            venueId: VENUE_ID,
            input: { totalCapacity: 25 }
        });

        // Assert
        expect(result.data).toEqual({
            venueId: VENUE_ID,
            totalCapacity: 25,
            isEnabled: true,
            allowsGroups: false
        });
        expect(scheduleListingMediaRevalidation).toHaveBeenCalledTimes(1);
    });
});
