/**
 * Adding, naming and taking out of service the units of a complex on a real database (HOS-4468).
 * The service opens its own transactions, so the rows are committed and deleted afterwards.
 */
import {
    accommodationCalendarSync,
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    amenities,
    asc,
    destinations,
    eq,
    rAccommodationUnitGroupAmenity,
    sql,
    users
} from '@repo/db';
import { PermissionEnum, type UnitGroupInput } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    AccommodationUnitGroupService,
    AccommodationUnitService
} from '../../../src/services/accommodation-unit';
import type { Actor } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation } from './helpers';

let groups: AccommodationUnitGroupService;
let service: AccommodationUnitService;
let ids: Awaited<ReturnType<typeof seedAccommodation>>;
let owner: Actor;

/** Everything a refused request must leave as it was. */
async function snapshot() {
    const db = getServiceTestDb();
    const { accommodationId } = ids;
    return {
        listing: await db
            .select()
            .from(accommodations)
            .where(eq(accommodations.id, accommodationId)),
        groups: await db
            .select()
            .from(accommodationUnitGroups)
            .where(eq(accommodationUnitGroups.accommodationId, accommodationId)),
        units: await db
            .select()
            .from(accommodationUnits)
            .where(eq(accommodationUnits.accommodationId, accommodationId))
            .orderBy(asc(accommodationUnits.sortOrder), asc(accommodationUnits.id)),
        occupancy: await db
            .select()
            .from(accommodationOccupancy)
            .where(eq(accommodationOccupancy.accommodationId, accommodationId)),
        connections: await db
            .select()
            .from(accommodationCalendarSync)
            .where(eq(accommodationCalendarSync.accommodationId, accommodationId))
    };
}

/** Leaves the listing as a complex with no units, in the given state. */
async function setListing(values: Partial<typeof accommodations.$inferInsert>) {
    await getServiceTestDb()
        .update(accommodations)
        .set(values)
        .where(eq(accommodations.id, ids.accommodationId));
}

async function createGroup(data: Partial<UnitGroupInput> = {}, amenityIds: string[] = []) {
    const { data: created, error } = await groups.create({
        actor: owner,
        accommodationId: ids.accommodationId,
        data: {
            name: 'Cabaña para 4',
            price: 30_000,
            capacity: 4,
            bedrooms: 1,
            bathrooms: 1,
            unitCount: 1,
            ...data
        },
        amenityIds
    });
    if (!created) throw new Error(`Not created: ${error?.message}`);
    return { groupId: created.group.id, unitIds: created.units.map(({ id }) => id) };
}

/** Shows the listing and every unit it has now, as the publication would. */
async function publishAll() {
    await getServiceTestDb()
        .update(accommodationUnits)
        .set({ status: 'PUBLISHED', firstPublishedAt: new Date() })
        .where(eq(accommodationUnits.accommodationId, ids.accommodationId));
    await setListing({ publicationStatus: 'PUBLISHED' });
}

const add = (groupId: string, count: number) =>
    service.addToGroup({ actor: owner, accommodationId: ids.accommodationId, groupId, count });
const patch = (unitId = '', data: { name?: string; outOfService?: boolean } = {}) =>
    service.patch({ actor: owner, accommodationId: ids.accommodationId, unitId, data });
const priceOfListing = async () => (await snapshot()).listing[0]?.price;

/** Starts both requests with the listing taken, and lets them go once both are waiting for it. */
async function atTheSameTime<T>(
    requests: readonly (() => Promise<T>)[]
): Promise<PromiseSettledResult<T>[]> {
    const db = getServiceTestDb();
    let running: Promise<T>[] = [];
    await db.transaction(async (tx) => {
        await tx
            .select({ id: accommodations.id })
            .from(accommodations)
            .where(eq(accommodations.id, ids.accommodationId))
            .for('update');
        running = requests.map((request) => request());
        await expect
            .poll(
                async () => {
                    // Outside the transaction: inside it, the activity is read once and kept.
                    const { rows } = await db.execute(
                        sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                            WHERE datname = current_database() AND wait_event_type = 'Lock'`
                    );
                    return (rows[0] as { n: number }).n;
                },
                { timeout: 10_000 }
            )
            .toBe(requests.length);
    });
    return Promise.allSettled(running);
}

beforeAll(() => {
    getServiceTestDb();
    groups = new AccommodationUnitGroupService({ logger: createLoggerMock() });
    service = new AccommodationUnitService({ logger: createLoggerMock() });
});

beforeEach(async () => {
    ids = await seedAccommodation(getServiceTestDb());
    owner = createActor({
        id: ids.userId,
        permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
    });
    await setListing({ family: 'COMPLEX', unitNoun: 'CABIN', publicationStatus: 'DRAFT' });
});

afterEach(async () => {
    const db = getServiceTestDb();
    await db.delete(accommodations).where(eq(accommodations.id, ids.accommodationId));
    await db.delete(destinations).where(eq(destinations.id, ids.destinationId));
    await db.delete(users).where(eq(users.id, ids.userId));
});

afterAll(async () => {
    await closeServiceTestPool();
});

describe('addToGroup', () => {
    it('the seventh unit shares the data of its group and copies nothing (AC-2.2)', async () => {
        const db = getServiceTestDb();
        const [amenity] = await db
            .insert(amenities)
            .values({
                slug: `grill-${crypto.randomUUID().slice(0, 8)}`,
                type: 'GENERAL_APPLIANCES'
            })
            .returning({ id: amenities.id });
        const { groupId } = await createGroup({ unitCount: 6 }, [amenity?.id ?? '']);
        const before = await snapshot();

        const { data } = await add(groupId, 1);

        expect(data?.units).toHaveLength(1);
        expect(data?.units[0]).toMatchObject({
            name: 'Cabaña 7',
            status: 'DRAFT',
            unitGroupId: groupId,
            sortOrder: 6
        });
        const after = await snapshot();
        expect(after.units).toHaveLength(7);
        expect(after.groups).toEqual(before.groups);
        expect(
            await db
                .select()
                .from(rAccommodationUnitGroupAmenity)
                .where(eq(rAccommodationUnitGroupAmenity.unitGroupId, groupId))
        ).toEqual([{ unitGroupId: groupId, amenityId: amenity?.id }]);
        await db.delete(amenities).where(eq(amenities.id, amenity?.id ?? ''));
    });

    it('in a published listing it is a draft and does not change the "Desde"', async () => {
        await createGroup();
        await publishAll();
        const { groupId } = await createGroup({ name: 'Barata', price: 10_000 });

        const { data } = await add(groupId, 2);

        expect(data?.units.map(({ status }) => status)).toEqual(['DRAFT', 'DRAFT']);
        expect(await priceOfListing()).toEqual({ price: 30_000, currency: 'ARS' });
    });

    it('brings back a draft listing price when the group had no units left', async () => {
        const { groupId, unitIds } = await createGroup();
        await getServiceTestDb()
            .update(accommodationUnits)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationUnits.id, unitIds[0] ?? ''));
        await setListing({ price: null });

        await add(groupId, 1);

        expect(await priceOfListing()).toEqual({ price: 30_000, currency: 'ARS' });
    });

    it('stops at 300 units per listing (AC-2.12)', async () => {
        const { groupId } = await createGroup();
        await getServiceTestDb()
            .insert(accommodationUnits)
            .values(
                Array.from({ length: 298 }, (_, index) => ({
                    accommodationId: ids.accommodationId,
                    unitGroupId: groupId,
                    name: `Relleno ${index}`
                }))
            );
        expect((await add(groupId, 2)).error).toMatchObject({
            code: 'UNIT_COUNT_EXCEEDED',
            reason: 'UNIT_COUNT_EXCEEDED',
            details: { max: 300 }
        });
        expect((await add(groupId, 1)).data?.units).toHaveLength(1);
        expect((await snapshot()).units).toHaveLength(300);
    });

    it.each([0, 51, 1.5])('refuses a count of %s', async (count) => {
        const { groupId } = await createGroup();
        expect((await add(groupId, count)).error?.code).toBe('VALIDATION_ERROR');
        expect((await snapshot()).units).toHaveLength(1);
    });
});

describe('the name', () => {
    it.each([
        'Cabaña 1',
        ' cabaña 1 ',
        'cabaña 1'
    ])('refuses "%s" when another unit is "Cabaña 1" (AC-2.3)', async (name) => {
        const { unitIds } = await createGroup({ unitCount: 2 });
        const before = await snapshot();

        const { error } = await patch(unitIds[1], { name, outOfService: true });

        expect(error).toMatchObject({
            code: 'UNIT_NAME_TAKEN',
            reason: 'UNIT_NAME_TAKEN',
            details: { name: name.trim() }
        });
        expect(await snapshot()).toEqual(before);
    });

    it('changes the case of its own name, and does not recompute', async () => {
        const { unitIds } = await createGroup({ unitCount: 2 });
        // A price that is not the right one: a recompute would fix it.
        await setListing({ price: { price: 1, currency: 'ARS' } });

        const { data } = await patch(unitIds[0], { name: '  CABAÑA 1 ' });

        expect(data).toMatchObject({ name: 'CABAÑA 1', updatedById: owner.id });
        expect(await priceOfListing()).toEqual({ price: 1, currency: 'ARS' });
    });

    it('two units asking for the same name at once: one gets it (AC-2.4)', async () => {
        const { unitIds } = await createGroup({ unitCount: 2 });

        const settled = await atTheSameTime([
            () => patch(unitIds[0], { name: 'El Ceibo' }),
            () => patch(unitIds[1], { name: 'el ceibo ' })
        ]);

        const results = settled.map((one) => (one.status === 'fulfilled' ? one.value : null));
        expect(results.filter((one) => one?.data)).toHaveLength(1);
        expect(results.filter((one) => one?.error?.code === 'UNIT_NAME_TAKEN')).toHaveLength(1);
        const names = (await snapshot()).units.map(({ name }) => name.toLowerCase());
        expect(names.filter((name) => name === 'el ceibo')).toHaveLength(1);
    });
});

describe('out of service', () => {
    it('moves the "Desde" to the next cheapest and back (AC-5.5)', async () => {
        const cheap = await createGroup({ name: 'Barata', price: 10_000 });
        await createGroup({ price: 30_000 });
        await publishAll();
        await patch(cheap.unitIds[0], { outOfService: true });
        expect(await priceOfListing()).toEqual({ price: 30_000, currency: 'ARS' });

        await patch(cheap.unitIds[0], { outOfService: false });
        expect(await priceOfListing()).toEqual({ price: 10_000, currency: 'ARS' });
    });

    it('keeps the unit published, with its calendar and its connection (AC-5.4)', async () => {
        const { unitIds } = await createGroup({ unitCount: 2 });
        const [unitId = ''] = unitIds;
        await publishAll();
        const db = getServiceTestDb();
        const { accommodationId } = ids;
        await db.insert(accommodationOccupancy).values({
            accommodationId,
            unitId,
            date: '2099-01-10',
            source: 'MANUAL',
            createdById: ids.userId
        });
        await db.insert(accommodationCalendarSync).values({
            accommodationId,
            unitId,
            provider: 'AIRBNB',
            accessTokenCiphertext: 'x',
            accessTokenIv: 'x',
            accessTokenAuthTag: 'x',
            createdById: ids.userId
        });
        const before = await snapshot();

        const { data } = await patch(unitId, { outOfService: true });

        expect(data).toMatchObject({ status: 'PUBLISHED', outOfService: true });
        const after = await snapshot();
        expect(after.occupancy).toHaveLength(1);
        expect(after.occupancy).toEqual(before.occupancy);
        expect(after.connections[0]?.isActive).toBe(true);
        expect(after.connections).toEqual(before.connections);
    });

    it('refuses the last operative unit of a published listing (AC-5.2)', async () => {
        const { groupId, unitIds } = await createGroup({ unitCount: 2 });
        await publishAll();
        // Neither a draft nor another one out of service counts.
        await add(groupId, 1);
        await patch(unitIds[0], { outOfService: true });
        const before = await snapshot();

        const { error } = await patch(unitIds[1], { outOfService: true, name: 'Otra' });

        expect(error).toMatchObject({ code: 'LAST_OPERATIVE_UNIT', reason: 'LAST_OPERATIVE_UNIT' });
        expect(await snapshot()).toEqual(before);
        // The draft is not one of them, and the same value again changes nothing.
        expect((await patch(before.units[2]?.id, { outOfService: true })).error).toBeUndefined();
        const again = await patch(unitIds[0], { outOfService: true });
        expect(again.data).toEqual({
            ...before.units.find(({ id }) => id === unitIds[0]),
            repairEnded: false
        });
    });

    it('says the repair ended only when the unit was out of service (AC-16.17)', async () => {
        const { unitIds } = await createGroup({ unitCount: 2 });
        const [unitId] = unitIds;
        const ended = async (data: { name?: string; outOfService?: boolean }) =>
            (await patch(unitId, data)).data?.repairEnded;

        expect(await ended({ outOfService: false })).toBe(false);
        expect(await ended({ outOfService: false, name: 'Coral' })).toBe(false);
        expect(await ended({ outOfService: true })).toBe(false);
        expect(await ended({ name: 'Ceibo' })).toBe(false);
        expect(await ended({ outOfService: false })).toBe(true);
        expect(await ended({ outOfService: false })).toBe(false);
    });

    it('two operative units at once: one stays (AC-5.2)', async () => {
        const { unitIds } = await createGroup({ unitCount: 2 });
        await publishAll();

        const settled = await atTheSameTime(
            unitIds.map((id) => () => patch(id, { outOfService: true }))
        );

        const codes = settled.map((one) =>
            one.status === 'fulfilled' ? (one.value.error?.code ?? 'OK') : 'REJECTED'
        );
        expect(codes.sort()).toEqual(['LAST_OPERATIVE_UNIT', 'OK']);
        expect((await snapshot()).units.filter((unit) => !unit.outOfService)).toHaveLength(1);
    });

    it('lets a listing that is not published have none', async () => {
        const { unitIds } = await createGroup();
        expect((await patch(unitIds[0], { outOfService: true })).data?.outOfService).toBe(true);
    });
});

describe('who and what may be edited', () => {
    it('answers a stranger like a listing that does not exist (AC-2.10)', async () => {
        const { groupId, unitIds } = await createGroup();
        const actor = createActor({ permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN] });
        const before = await snapshot();
        for (const accommodationId of [ids.accommodationId, crypto.randomUUID()]) {
            const results = [
                await service.addToGroup({ actor, accommodationId, groupId, count: 1 }),
                await service.patch({
                    actor,
                    accommodationId,
                    unitId: unitIds[0] ?? '',
                    data: { name: 'Robada' }
                })
            ];
            for (const { error } of results) {
                expect(error).toMatchObject({
                    code: 'NOT_FOUND',
                    message: 'accommodation not found'
                });
            }
        }
        expect(await snapshot()).toEqual(before);
    });

    it('does not reach a group or unit through another listing of the same owner', async () => {
        const { groupId, unitIds } = await createGroup();
        const db = getServiceTestDb();
        const other = await seedAccommodation(db);
        await db
            .update(accommodations)
            .set({ ownerId: ids.userId, family: 'COMPLEX', unitNoun: 'CABIN' })
            .where(eq(accommodations.id, other.accommodationId));
        const input = { actor: owner, accommodationId: other.accommodationId };
        const before = await snapshot();

        const added = await service.addToGroup({ ...input, groupId, count: 1 });
        // An edit that changes nothing never reaches the UPDATE: only the lock can refuse it.
        const edits = [
            await service.patch({ ...input, unitId: unitIds[0] ?? '', data: { name: 'Robada' } }),
            await service.patch({ ...input, unitId: unitIds[0] ?? '', data: {} })
        ];

        expect([added, ...edits].map(({ error }) => error?.code)).toEqual(
            Array(3).fill('NOT_FOUND')
        );
        expect(await snapshot()).toEqual(before);
        await db.delete(accommodations).where(eq(accommodations.id, other.accommodationId));
        await db.delete(destinations).where(eq(destinations.id, other.destinationId));
        await db.delete(users).where(eq(users.id, other.userId));
    });

    it('a common listing has no units, and its rows do not change', async () => {
        await setListing({ family: 'SINGLE', unitNoun: null });
        const before = await snapshot();
        const id = crypto.randomUUID();

        expect((await add(id, 1)).error?.code).toBe('FAMILY_HAS_NO_UNITS');
        expect((await patch(id, { outOfService: true })).error?.code).toBe('FAMILY_HAS_NO_UNITS');
        expect(await snapshot()).toEqual(before);
    });
});
