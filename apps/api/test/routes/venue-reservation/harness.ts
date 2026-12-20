/**
 * Shared fixtures of the venue reservation route tests (HOS-2275).
 *
 * The routes run the REAL `VenueReservationService` against the in-memory models
 * the service-core suite uses, so what these tests prove (error order, the
 * `details.reason` the client reads, the views that leave the API) is what the
 * code does, not what a mock says. Only the collaborators outside the service are
 * replaced: the listing-access ports and the emails.
 *
 * Not a test file: each suite installs its own `vi.mock` and calls
 * {@link serviceCoreMock} from the factory.
 */

import type { VenueReservationSetting } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import {
    FakeBenefitModel,
    FakeMemberModel,
    FakeReservationModel,
    FakeSettingModel,
    runInFakeTransaction
} from '../../../../../packages/service-core/test/services/venue-reservation/fakes';

export const OWNER = '11111111-1111-4111-8111-111111111111';
export const STRANGER = '22222222-2222-4222-8222-222222222222';
export const GUEST = '33333333-3333-4333-8333-333333333333';
export const OTHER_GUEST = '44444444-4444-4444-8444-444444444444';
export const VENUE = '55555555-5555-4555-8555-555555555555';
export const OTHER_VENUE = '66666666-6666-4666-8666-666666666666';
/** The instant the suites freeze: noon in Buenos Aires. */
export const NOW_ISO = '2026-12-19T15:00:00.000Z';

/** Mutable world the fake models and ports read. Reset with {@link resetWorld}. */
export const world = {
    businessLines: ['food', 'nightlife'] as string[],
    publicationStatus: 'PUBLISHED',
    openingHours: null as unknown,
    codeSeq: 0,
    settings: new Map<string, VenueReservationSetting>(),
    reservations: undefined as unknown as FakeReservationModel,
    members: undefined as unknown as FakeMemberModel,
    benefits: new FakeBenefitModel()
};
world.reservations = new FakeReservationModel(world.settings);
world.members = new FakeMemberModel(world.reservations, (id) =>
    id === VENUE || id === OTHER_VENUE
        ? { name: 'Parrilla Don José', slug: 'parrilla-don-jose' }
        : null
);

/** Clears every row and restores the defaults. */
export function resetWorld(): void {
    world.businessLines = ['food', 'nightlife'];
    world.publicationStatus = 'PUBLISHED';
    world.openingHours = null;
    world.codeSeq = 0;
    world.settings.clear();
    world.reservations.rows.clear();
    world.members.rows.clear();
    world.benefits.rows.clear();
}

/** Stores a setting for a venue. */
export function setCapacity(
    totalCapacity: number,
    isEnabled = true,
    venueId = VENUE,
    allowsGroups = false
): void {
    world.settings.set(venueId, {
        id: `setting-${venueId}`,
        venueId,
        totalCapacity,
        isEnabled,
        allowsGroups,
        deletedAt: null
    } as unknown as VenueReservationSetting);
}

const venueRow = (id: string) => ({
    id,
    name: 'Parrilla Don José',
    slug: 'parrilla-don-jose',
    ownerId: OWNER,
    businessLines: world.businessLines,
    openingHours: world.openingHours,
    publicationStatus: world.publicationStatus,
    deletedAt: null
});

const venueModel = {
    findById: async (id: string) => (id === VENUE || id === OTHER_VENUE ? venueRow(id) : null),
    findByIds: async (ids: readonly string[]) =>
        ids.filter((id) => id === VENUE || id === OTHER_VENUE).map(venueRow)
};

/**
 * Builds the `@repo/service-core` mock: the real package, with
 * `VenueReservationService` wired to the in-memory models and a `VenueService`
 * stand-in (the routes of the venue module construct one at import time).
 *
 * @param actual - The real module, from `importOriginal`.
 */
export function serviceCoreMock(actual: typeof import('@repo/service-core')) {
    class TestVenueReservationService extends actual.VenueReservationService {
        constructor() {
            super({
                reservationModel: world.reservations as never,
                settingModel: new FakeSettingModel(world.settings) as never,
                venueModel: venueModel as never,
                memberModel: world.members as never,
                benefitModel: world.benefits as never,
                runInTransaction: runInFakeTransaction,
                newShortCode: () => `CODE${String(++world.codeSeq).padStart(4, '0')}`
            });
        }
    }
    class TestVenueGroupService extends actual.VenueGroupService {
        constructor() {
            super({
                reservationModel: world.reservations as never,
                memberModel: world.members as never,
                venueModel: venueModel as never,
                runInTransaction: runInFakeTransaction
            });
        }
    }
    class TestVenueBirthdayBenefitService extends actual.VenueBirthdayBenefitService {
        constructor() {
            super({ benefitModel: world.benefits as never, venueModel: venueModel as never });
        }
    }
    return {
        ...actual,
        VenueReservationService: TestVenueReservationService,
        VenueGroupService: TestVenueGroupService,
        VenueBirthdayBenefitService: TestVenueBirthdayBenefitService,
        VenueService: class {
            model = {};
        }
    };
}

/** An effective set holding exactly `keys` (value 1) for the owner. */
export function effectiveSetOf(args: {
    readonly userId: string;
    readonly vertical: Parameters<typeof rehydrateEffectiveSet>[0]['vertical'];
    readonly keys: readonly string[];
}) {
    return rehydrateEffectiveSet({
        version: 1,
        userId: args.userId,
        vertical: args.vertical,
        hasLiveNonTrialTitle: false,
        inheritsTouristVip: false,
        entries: args.keys.map((key) => ({ key, value: 1, strategy: 'MAX' as const }))
    });
}

/** A valid `POST /protected/venue-reservations` body. */
export function requestBody(over: Record<string, unknown> = {}) {
    return {
        venueId: VENUE,
        kind: 'TABLE',
        date: '2026-12-26',
        time: '21:00',
        partySize: 2,
        phone: '+54 9 3442 123456',
        ...over
    };
}
