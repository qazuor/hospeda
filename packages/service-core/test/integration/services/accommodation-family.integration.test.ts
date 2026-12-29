/**
 * Changing a listing between a common one, a complex and a hotel on a real database (HOS-4474).
 * The service opens its own transaction, so the rows are committed and deleted afterwards. The
 * race against the publication is in `apps/api`.
 */
import {
    accommodationCalendarSync,
    accommodationConversionSources,
    accommodationConversions,
    accommodationMedia,
    accommodationUnitGroups,
    accommodationUnits,
    eq,
    listingPurgeModel
} from '@repo/db';
import {
    type AccommodationFamilyHttpBody,
    OccupancySourceEnum,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccommodationFamilyService } from '../../../src/services/accommodation-unit';
import type { Actor } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    addCalendar,
    addOtherListing,
    addPublication,
    addUnits,
    cleanFamilyListing,
    connection,
    ids,
    seedFamilyListing,
    setListing,
    snapshot,
    TO
} from './accommodation-family.fixtures';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

const flag = vi.hoisted(() => ({ on: true }));
vi.mock('../../../src/services/accommodation-unit/accommodation-families-flag', () => ({
    canUseAccommodationFamilies: async () => flag.on
}));

const { FAMILY_LOCKED, UNITS_WOULD_BE_DISCARDED } = ServiceErrorCode;

let service: AccommodationFamilyService;
let owner: Actor;

const change = (data: AccommodationFamilyHttpBody, actor = owner) =>
    service.change({ actor, accommodationId: ids.accommodationId, data });

/** Runs a request that must be refused, and proves it changed no row. */
async function refused(
    data: AccommodationFamilyHttpBody,
    code: ServiceErrorCode,
    details?: unknown,
    actor = owner
) {
    const before = await snapshot();
    const { data: changed, error } = await change(data, actor);
    expect(changed).toBeUndefined();
    expect(error?.code).toBe(code);
    if (details !== undefined) expect(error?.details).toEqual(details);
    expect(await snapshot()).toEqual(before);
}

beforeAll(() => {
    getServiceTestDb();
    service = new AccommodationFamilyService({ logger: createLoggerMock() });
});

beforeEach(async () => {
    flag.on = true;
    await seedFamilyListing();
    owner = createActor({
        id: ids.userId,
        permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
    });
});

afterEach(cleanFamilyListing);

afterAll(async () => {
    await closeServiceTestPool();
});

describe('from a common listing', () => {
    it.each([
        'COMPLEX',
        'HOTEL'
    ] as const)('to %s, its price and capacity go to a first unit in draft (AC-1.7)', async (family) => {
        await setListing({
            price: { price: 45_000.5, currency: 'USD' } as never,
            extraInfo: { capacity: 5, bedrooms: 2, bathrooms: 1, minNights: 3 } as never
        });

        const { data } = await change({ ...TO[family], plannedUnitCount: 4 });

        expect(data).toMatchObject({ ...TO[family], plannedUnitCount: 4 });
        const { listing, groups, units } = await snapshot();
        expect(listing).toMatchObject({ ...TO[family], plannedUnitCount: 4 });
        expect(groups).toHaveLength(1);
        expect(groups[0]).toMatchObject({
            name: 'Seed Accommodation',
            saleMode: 'UNIT',
            priceMinor: 4_500_050,
            currency: 'USD',
            capacity: 5,
            bedrooms: 2,
            bathrooms: 1
        });
        expect(units).toHaveLength(1);
        expect(units[0]).toMatchObject({ status: 'DRAFT', unitGroupId: groups[0]?.id });
        // The listing shows now what its unit says.
        expect(listing.price).toEqual({ price: 45_000.5, currency: 'USD' });
        expect(listing.extraInfo).toMatchObject({ capacity: 5, minNights: 3 });
    });

    it('without data nor calendar it has no units yet', async () => {
        await change(TO.COMPLEX);

        const { listing, groups, units } = await snapshot();
        expect(listing).toMatchObject({ family: 'COMPLEX', unitNoun: 'CABIN' });
        expect([groups, units]).toEqual([[], []]);
    });

    it('a price of 0 stays empty', async () => {
        await setListing({
            price: { price: 0, currency: 'ARS' } as never,
            extraInfo: { capacity: 2 } as never
        });

        await change(TO.COMPLEX);

        const { listing, groups } = await snapshot();
        expect(groups[0]).toMatchObject({ priceMinor: null, capacity: 2 });
        expect(listing.price).toBeNull();
    });

    it('only with a calendar, all of it goes to the first unit', async () => {
        await addCalendar();
        const before = await snapshot();

        const { error } = await change(TO.HOTEL);

        expect(error).toBeUndefined();
        const { units, connections, exports, days } = await snapshot();
        expect(units).toHaveLength(1);
        const unitId = units[0]?.id;
        expect(connections).toEqual([expect.objectContaining({ unitId, isActive: true })]);
        expect(exports).toEqual([
            {
                ...before.exports[0],
                unitId,
                uidScope: ids.accommodationId,
                updatedAt: expect.any(Date)
            }
        ]);
        expect(days.map((day) => [day.id, day.unitId])).toEqual(
            before.days.map((day) => [day.id, unitId])
        );
    });

    it('its photos stay in the listing', async () => {
        await getServiceTestDb().insert(accommodationMedia).values({
            accommodationId: ids.accommodationId,
            url: 'https://example.test/a.jpg',
            moderationState: 'APPROVED',
            state: 'visible',
            sortOrder: 0
        });
        const before = await snapshot();
        await setListing({ extraInfo: { capacity: 2 } as never });

        await change(TO.COMPLEX);

        expect((await snapshot()).media).toEqual(before.media);
    });

    it.each([
        ['capacity', { capacity: 101 }, 'zodError.accommodationUnitGroup.capacity.max'],
        ['bedrooms', { bedrooms: 51 }, 'zodError.accommodationUnitGroup.bedrooms.max'],
        ['bathrooms', { bathrooms: 51 }, 'zodError.accommodationUnitGroup.bathrooms.max']
    ])('refuses a %s that no group admits, naming it', async (field, extraInfo, messageKey) => {
        await setListing({ extraInfo: extraInfo as never });

        await refused(TO.COMPLEX, ServiceErrorCode.VALIDATION_ERROR, [{ field, messageKey }]);
    });

    it.each([
        ['alone', null],
        ['with a capacity', { capacity: 2 }]
    ])('refuses a listing that reads the same calendar twice, %s', async (_name, extraInfo) => {
        await setListing({ extraInfo: extraInfo as never });
        await addCalendar();
        await getServiceTestDb()
            .insert(accommodationCalendarSync)
            .values(connection({ provider: OccupancySourceEnum.BOOKING, feedDigest: 'a' }));

        await refused(TO.COMPLEX, ServiceErrorCode.CALENDAR_ALREADY_CONNECTED, {
            unitName: null,
            listingName: 'Seed Accommodation'
        });
    });

    it.each([
        ['SINGLE', null],
        ['COMPLEX', 'Tres']
    ] as const)('refuses a calendar that another %s of the owner reads', async (family, unitName) => {
        await setListing({ extraInfo: { capacity: 2 } as never });
        await addCalendar();
        await addOtherListing(family);

        await refused(TO.COMPLEX, ServiceErrorCode.CALENDAR_ALREADY_CONNECTED, {
            unitName,
            listingName: 'Otra ficha'
        });
    });

    it('refuses with the function off, and a class of another family', async () => {
        await refused(
            { ...TO.COMPLEX, type: 'HOTEL' as never },
            ServiceErrorCode.TYPE_NOT_ALLOWED_FOR_FAMILY
        );
        flag.on = false;
        await refused(TO.COMPLEX, ServiceErrorCode.FAMILY_NOT_AVAILABLE);
    });
});

describe('back to a common listing', () => {
    it.each([
        'COMPLEX',
        'HOTEL'
    ] as const)('from %s without units it needs no confirmation, and keeps its content (AC-1.5)', async (family) => {
        const { groupId } = await addUnits(family);
        await getServiceTestDb()
            .delete(accommodationUnits)
            .where(eq(accommodationUnits.unitGroupId, groupId));
        const before = await snapshot();
        // Leaving is always possible, also with the function off.
        flag.on = false;

        const { error } = await change(TO.SINGLE);

        expect(error).toBeUndefined();
        const { listing, groups, areas, media } = await snapshot();
        expect(listing).toMatchObject({
            family: 'SINGLE',
            unitNoun: null,
            plannedUnitCount: null,
            price: null,
            extraInfo: { minNights: 2 },
            name: before.listing.name,
            summary: before.listing.summary,
            description: before.listing.description
        });
        expect([groups, areas]).toEqual([[], []]);
        expect(media.map(({ url }) => url)).toEqual(before.media.map(({ url }) => url));
    });

    it('with units it asks first (AC-1.6)', async () => {
        const { unitId } = await addUnits('COMPLEX');
        await addCalendar(unitId);

        await refused(TO.SINGLE, UNITS_WOULD_BE_DISCARDED, { unitCount: 2 });
        await refused({ ...TO.SINGLE, confirmDiscard: false }, UNITS_WOULD_BE_DISCARDED);
    });

    it('confirmed, it deletes the units and leaves their calendar to the retry (AC-1.6)', async () => {
        const db = getServiceTestDb();
        const { unitId } = await addUnits('HOTEL');
        await addCalendar(unitId);
        const { connections: before } = await snapshot();

        const { error } = await change({ ...TO.SINGLE, confirmDiscard: true });

        expect(error).toBeUndefined();
        const { listing, groups, units, areas, media, exports, days, connections } =
            await snapshot();
        expect(listing).toMatchObject({ family: 'SINGLE', unitNoun: null, price: null });
        expect([groups, units, areas, exports, days]).toEqual([[], [], [], [], []]);
        // The photo of the listing and the one of the area stay; the one of the group goes.
        expect(
            media.map((photo) => [
                photo.unitGroupId,
                photo.commonAreaId,
                photo.remoteDeletionPendingAt !== null
            ])
        ).toEqual([
            [null, null, false],
            [null, null, false],
            [null, null, true]
        ]);
        expect(connections).toEqual([
            expect.objectContaining({
                id: before[0]?.id,
                isActive: false,
                remoteDeletionPendingAt: expect.any(Date)
            })
        ]);

        // The retry writes on the row while it revokes, and deletes it at the end.
        const connectionId = connections[0]?.id ?? '';
        await db
            .update(accommodationCalendarSync)
            .set({ lastErrorMessage: 'later' })
            .where(eq(accommodationCalendarSync.id, connectionId));
        const { items } = await listingPurgeModel.listMarkedCalendarConnections({
            after: null,
            limit: 50
        });
        expect(items.map((item) => item.connectionId)).toContain(connectionId);
        expect(await listingPurgeModel.deleteMarkedCalendarConnection({ connectionId })).toBe(true);
    });
});

describe('between a complex and a hotel', () => {
    it.each([
        ['COMPLEX', 'HOTEL'],
        ['HOTEL', 'COMPLEX']
    ] as const)('from %s to %s it keeps everything', async (from, to) => {
        const { unitId } = await addUnits(from);
        await addCalendar(unitId);
        const { listing, events: _e, slugs: _s, ...before } = await snapshot();

        const { data } = await change(TO[to]);

        // The planned count was not sent, so the saved one stays.
        expect(data).toMatchObject({ ...TO[to], plannedUnitCount: 6 });
        const { listing: now, events: _e2, slugs: _s2, ...after } = await snapshot();
        expect(after).toEqual(before);
        expect(now).toMatchObject({
            ...TO[to],
            price: listing.price,
            extraInfo: listing.extraInfo
        });
    });

    it('a hotel that sells by the bed cannot be a complex (AC-1.9)', async () => {
        await addUnits('HOTEL', 'BED');
        await getServiceTestDb()
            .insert(accommodationUnitGroups)
            .values(
                [
                    { name: 'Dormi mixto', saleMode: 'BED' as const, sortOrder: 1 },
                    { name: 'Doble', saleMode: 'UNIT' as const, sortOrder: 2 }
                ].map((group) => ({ ...group, accommodationId: ids.accommodationId }))
            );

        await refused(TO.COMPLEX, ServiceErrorCode.FAMILY_INCOMPATIBLE_GROUPS, {
            groupNames: ['Dormi', 'Dormi mixto']
        });
    });
});

describe('a family that is already fixed', () => {
    it.each([
        'admin',
        'delegate',
        'job',
        'owner'
    ] as const)('refuses a draft that %s published once (AC-1.8)', async (actorType) => {
        await addPublication(actorType);
        await refused(TO.COMPLEX, FAMILY_LOCKED);
    });

    it('refuses a published listing', async () => {
        await setListing({ publicationStatus: 'PUBLISHED' });
        await refused(TO.HOTEL, FAMILY_LOCKED);
    });

    it('refuses a listing with an open conversion', async () => {
        const db = getServiceTestDb();
        const [conversion] = await db
            .insert(accommodationConversions)
            .values({
                ownerId: ids.userId,
                kind: 'CONVERT',
                targetAccommodationId: ids.accommodationId,
                targetFamily: 'COMPLEX'
            } as never)
            .returning();
        await db.insert(accommodationConversionSources).values({
            conversionId: conversion?.id ?? '',
            accommodationId: ids.accommodationId,
            isOpen: true
        });
        await refused(TO.COMPLEX, FAMILY_LOCKED);
    });

    it('answers a stranger and a missing listing the same', async () => {
        const stranger = createActor({
            id: crypto.randomUUID(),
            permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
        });
        await refused(TO.COMPLEX, ServiceErrorCode.NOT_FOUND, undefined, stranger);
        const { error } = await service.change({
            actor: owner,
            accommodationId: crypto.randomUUID(),
            data: TO.COMPLEX
        });
        expect(error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});

describe('what goes with the change', () => {
    it('what the listing already is changes no row, also with the function off', async () => {
        flag.on = false;
        const before = await snapshot();

        const { data } = await change(TO.SINGLE);

        expect(data).toMatchObject({ family: 'SINGLE', type: 'CABIN', slug: before.listing.slug });
        expect(await snapshot()).toEqual(before);
    });

    it('a new class moves the address of the draft, keeps the old one and is recorded', async () => {
        const { slug } = (await snapshot()).listing;

        const { data } = await change({ ...TO.HOTEL });

        expect(data?.slug).toMatch(/^hotel-seed-accommodation/);
        const { listing, slugs, events } = await snapshot();
        expect(listing.slug).toBe(data?.slug);
        expect(slugs.map((row) => row.oldSlug)).toEqual([slug]);
        expect(events).toEqual([
            expect.objectContaining({
                eventType: 'listing.edited',
                changes: expect.arrayContaining([expect.objectContaining({ field: 'family' })])
            })
        ]);
    });
});
