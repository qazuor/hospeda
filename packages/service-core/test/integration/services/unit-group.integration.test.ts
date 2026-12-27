/**
 * The unit groups of a complex or hotel on a real database (HOS-4472). The service opens its own
 * transactions, so the rows are committed and deleted afterwards.
 */
import {
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    amenities,
    asc,
    destinations,
    eq,
    inArray,
    rAccommodationAmenity,
    rAccommodationUnitGroupAmenity,
    users
} from '@repo/db';
import { PermissionEnum, type UnitGroupInput } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccommodationUnitGroupService } from '../../../src/services/accommodation-unit';
import type { Actor } from '../../../src/types';
import { runWithAdministrativeAuthorization } from '../../../src/utils/administrative-authorization';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation } from './helpers';

const INPUT: UnitGroupInput = {
    name: 'Cabaña para 4',
    price: 30_000,
    capacity: 4,
    bedrooms: 1,
    bathrooms: 1,
    unitCount: 6
};

let service: AccommodationUnitGroupService;
let ids: Awaited<ReturnType<typeof seedAccommodation>>;
let owner: Actor;
let amenityIds: string[] = [];

/** Everything a refused request must leave as it was. */
async function snapshot() {
    const db = getServiceTestDb();
    const { accommodationId } = ids;
    const groups = await db
        .select()
        .from(accommodationUnitGroups)
        .where(eq(accommodationUnitGroups.accommodationId, accommodationId))
        .orderBy(asc(accommodationUnitGroups.sortOrder));
    return {
        listing: await db
            .select()
            .from(accommodations)
            .where(eq(accommodations.id, accommodationId)),
        groups,
        units: await db
            .select()
            .from(accommodationUnits)
            .where(eq(accommodationUnits.accommodationId, accommodationId))
            .orderBy(asc(accommodationUnits.name)),
        shared: await db
            .select()
            .from(rAccommodationAmenity)
            .where(eq(rAccommodationAmenity.accommodationId, accommodationId)),
        own:
            groups.length === 0
                ? []
                : await db
                      .select()
                      .from(rAccommodationUnitGroupAmenity)
                      .where(
                          inArray(
                              rAccommodationUnitGroupAmenity.unitGroupId,
                              groups.map(({ id }) => id)
                          )
                      )
    };
}

/** Leaves the listing as a draft of the family. */
async function setFamily(family: 'SINGLE' | 'COMPLEX' | 'HOTEL') {
    const unitNoun = { SINGLE: null, COMPLEX: 'CABIN', HOTEL: 'ROOM' } as const;
    await getServiceTestDb()
        .update(accommodations)
        .set({ family, unitNoun: unitNoun[family], publicationStatus: 'DRAFT' })
        .where(eq(accommodations.id, ids.accommodationId));
}

const create = (data: Partial<UnitGroupInput> = {}, more: Record<string, unknown> = {}) =>
    service.create({
        actor: owner,
        accommodationId: ids.accommodationId,
        data: { ...INPUT, ...data },
        ...more
    });

async function created(data: Partial<UnitGroupInput> = {}, more: Record<string, unknown> = {}) {
    const result = await create(data, more);
    if (!result.data) throw new Error(`Not created: ${result.error?.message}`);
    return result.data;
}

/** Inserts units straight into a group, to get near the maximum. */
async function fillUnits(unitGroupId: string, count: number) {
    await getServiceTestDb()
        .insert(accommodationUnits)
        .values(
            Array.from({ length: count }, (_, index) => ({
                accommodationId: ids.accommodationId,
                unitGroupId,
                name: `Relleno ${index}`
            }))
        );
}

beforeAll(() => {
    getServiceTestDb();
    service = new AccommodationUnitGroupService({ logger: createLoggerMock() });
});

beforeEach(async () => {
    const db = getServiceTestDb();
    ids = await seedAccommodation(db);
    owner = createActor({
        id: ids.userId,
        permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
    });
    await setFamily('COMPLEX');
    const rows = await db
        .insert(amenities)
        .values(
            ['grill', 'pool', 'retired'].map((name) => ({
                slug: `${name}-${crypto.randomUUID().slice(0, 8)}`,
                type: 'GENERAL_APPLIANCES' as const,
                ...(name === 'retired' ? { deletedAt: new Date() } : {})
            }))
        )
        .returning({ id: amenities.id });
    amenityIds = rows.map(({ id }) => id);
});

afterEach(async () => {
    const db = getServiceTestDb();
    await db.delete(accommodations).where(eq(accommodations.id, ids.accommodationId));
    await db.delete(amenities).where(inArray(amenities.id, amenityIds));
    await db.delete(destinations).where(eq(destinations.id, ids.destinationId));
    await db.delete(users).where(eq(users.id, ids.userId));
});

afterAll(async () => {
    await closeServiceTestPool();
});

describe('create', () => {
    it('creates one group and 6 named drafts (AC-2.1)', async () => {
        const { group, units } = await created({}, { amenityIds: [amenityIds[0]] });

        const saved = await snapshot();
        expect(saved.groups).toHaveLength(1);
        expect(saved.groups[0]).toMatchObject({ id: group.id, priceMinor: 3_000_000, version: 1 });
        expect(units.map(({ name }) => name)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `Cabaña ${n}`));
        expect(saved.units.map(({ name, status }) => [name, status])).toEqual(
            [1, 2, 3, 4, 5, 6].map((n) => [`Cabaña ${n}`, 'DRAFT'])
        );
        expect(saved.own).toEqual([{ unitGroupId: group.id, amenityId: amenityIds[0] }]);
        // Recomputed in the same transaction: the preview of a draft shows its price.
        expect(saved.listing[0]?.price).toEqual({ price: 30_000, currency: 'ARS' });
    });

    it('uses the first free numbers of the whole listing', async () => {
        const db = getServiceTestDb();
        const { units } = await created({ unitCount: 4 });
        await db
            .update(accommodationUnits)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationUnits.id, units[1]?.id ?? ''));

        const second = await created({ name: 'Otra', unitCount: 2 });

        expect(second.units.map(({ name }) => name)).toEqual(['Cabaña 2', 'Cabaña 5']);
        expect(second.group.sortOrder).toBe(1);
    });

    it('a dorm of 6 beds is one unit (AC-2.8)', async () => {
        await setFamily('HOTEL');
        await created({
            saleMode: 'BED',
            capacity: 6,
            unitCount: 1,
            bathroomKind: 'SHARED',
            bathrooms: undefined
        });
        const { groups, units } = await snapshot();
        expect(units).toHaveLength(1);
        expect(groups[0]?.bathrooms).toBe(0);
    });

    it.each([
        ['BED_SALE_REQUIRES_HOTEL', { saleMode: 'BED' }],
        ['UNIT_CURRENCY_MISMATCH', { currency: 'USD' }],
        ['VALIDATION_ERROR', { price: 0 }],
        ['VALIDATION_ERROR', { capacity: 0 }]
    ])('answers %s and saves nothing', async (code, data) => {
        await created({ unitCount: 1 });
        const before = await snapshot();
        const result = await create(data as Partial<UnitGroupInput>);
        expect(result.error?.code).toBe(code);
        expect(await snapshot()).toEqual(before);
    });

    it('two requests near 300 units: one fails (AC-2.12)', async () => {
        const { group } = await created({ unitCount: 1 });
        await fillUnits(group.id, 297);

        const results = await Promise.all([
            create({ name: 'A', unitCount: 2 }),
            create({ name: 'B', unitCount: 2 })
        ]);

        const refused = results.filter(({ error }) => error);
        expect(refused).toHaveLength(1);
        expect(refused[0]?.error).toMatchObject({
            code: 'UNIT_COUNT_EXCEEDED',
            details: { max: 300 }
        });
        expect((await snapshot()).units).toHaveLength(300);
    });

    it('a common listing gets no group and keeps its amenities (AC-2.13)', async () => {
        await getServiceTestDb()
            .insert(rAccommodationAmenity)
            .values({ accommodationId: ids.accommodationId, amenityId: amenityIds[1] ?? '' });
        await setFamily('SINGLE');
        const before = await snapshot();

        const result = await create({}, { amenityIds: [amenityIds[0]] });

        expect(result.error).toMatchObject({
            code: 'FAMILY_HAS_NO_UNITS',
            reason: 'FAMILY_HAS_NO_UNITS'
        });
        expect(before.shared).toHaveLength(1);
        expect(await snapshot()).toEqual(before);
    });
});

describe('who may edit', () => {
    const missing = crypto.randomUUID();

    it('answers another owner exactly like a listing that does not exist', async () => {
        const stranger = createActor({ permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN] });
        const before = await snapshot();
        const foreign = await service.create({
            actor: stranger,
            accommodationId: ids.accommodationId,
            data: INPUT
        });
        const absent = await service.create({
            actor: stranger,
            accommodationId: missing,
            data: INPUT
        });
        expect(foreign.error?.code).toBe('NOT_FOUND');
        expect(foreign.error?.message).toBe(absent.error?.message);
        expect(await snapshot()).toEqual(before);
    });

    it('lets staff edit, and support only inside an authorized action 15', async () => {
        const { group } = await created({ unitCount: 1 });
        const edit = (actor: Actor, version: number) =>
            service.patch({
                actor,
                accommodationId: ids.accommodationId,
                groupId: group.id,
                data: { version, capacity: 4 + version }
            });
        const people = await getServiceTestDb()
            .insert(users)
            .values(
                [0, 1].map(() => ({
                    email: `hos4472-${crypto.randomUUID()}@example.com`,
                    displayName: 'Staff'
                }))
            )
            .returning({ id: users.id });
        const staff = createActor({
            id: people[0]?.id,
            permissions: [PermissionEnum.ACCOMMODATION_UPDATE_ANY]
        });
        const support = createActor({
            id: people[1]?.id,
            permissions: [PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT]
        });

        expect((await edit(staff, 1)).data?.group.version).toBe(2);
        expect((await edit(support, 2)).error?.code).toBe('NOT_FOUND');
        const authorized = await runWithAdministrativeAuthorization({
            authorization: { action: 'ACC_15', subjectId: ids.userId },
            run: () => edit(support, 2)
        });
        expect(authorized.data?.group.version).toBe(3);

        await getServiceTestDb()
            .delete(users)
            .where(
                inArray(
                    users.id,
                    people.map(({ id }) => id)
                )
            );
    });

    it('does not reach a group through another listing of the same owner', async () => {
        const { group } = await created({ unitCount: 1 });
        const db = getServiceTestDb();
        const other = await seedAccommodation(db);
        await db
            .update(accommodations)
            .set({ ownerId: ids.userId, family: 'COMPLEX', unitNoun: 'CABIN' })
            .where(eq(accommodations.id, other.accommodationId));

        // One that changes nothing never reaches the UPDATE: only the lock can refuse it.
        for (const data of [{ version: 1, name: 'Robada' }, { version: 1 }]) {
            const result = await service.patch({
                actor: owner,
                accommodationId: other.accommodationId,
                groupId: group.id,
                data
            });
            expect(result.error?.code).toBe('NOT_FOUND');
        }
        await db.delete(accommodations).where(eq(accommodations.id, other.accommodationId));
        await db.delete(destinations).where(eq(destinations.id, other.destinationId));
        await db.delete(users).where(eq(users.id, other.userId));
    });
});

describe('patch', () => {
    const patch = (groupId: string, data: Record<string, unknown>, more = {}) =>
        service.patch({
            actor: owner,
            accommodationId: ids.accommodationId,
            groupId,
            data: { version: 1, ...data },
            ...more
        });

    it('two edits over the same version: one wins and is not overwritten (AC-2.11)', async () => {
        const { group } = await created({ unitCount: 1 });
        const results = await Promise.all([
            patch(group.id, { price: 40_000 }),
            patch(group.id, { price: 50_000 })
        ]);
        const winner = results.find(({ data }) => data)?.data?.group;
        const refused = results.filter(({ error }) => error);
        expect(refused).toHaveLength(1);
        expect(refused[0]?.error).toMatchObject({
            code: 'STALE_VERSION',
            details: { currentVersion: 2 }
        });
        const { groups, listing } = await snapshot();
        expect(groups[0]).toMatchObject({ version: 2, priceMinor: winner?.priceMinor });
        expect(listing[0]?.price).toEqual({
            price: (winner?.priceMinor ?? 0) / 100,
            currency: 'ARS'
        });
    });

    it('refreshes when the group was last changed (HOS-4473)', async () => {
        const db = getServiceTestDb();
        const { group } = await created({ unitCount: 1 });
        const old = new Date('2026-01-01T00:00:00.000Z');
        await db
            .update(accommodationUnitGroups)
            .set({ updatedAt: old })
            .where(eq(accommodationUnitGroups.id, group.id));

        await patch(group.id, { name: 'Para 6' });

        const { groups } = await snapshot();
        expect(groups[0]?.updatedAt.getTime()).toBeGreaterThan(old.getTime());
    });

    it('stores the exact amenities, and refuses one of the whole listing (AC-3.7)', async () => {
        const [grill = '', pool = '', retired = ''] = amenityIds;
        const db = getServiceTestDb();
        const { group } = await created({ unitCount: 1 }, { amenityIds: [grill, grill] });
        await db
            .insert(rAccommodationAmenity)
            .values({ accommodationId: ids.accommodationId, amenityId: pool });
        const [row] = await db.select().from(amenities).where(eq(amenities.id, pool));
        const before = await snapshot();

        const shared = await patch(group.id, { name: 'X' }, { amenityIds: [grill, pool] });
        expect(shared.error?.code).toBe('VALIDATION_ERROR');
        expect(shared.error?.message).toContain(row?.slug);
        const gone = await patch(group.id, { name: 'X' }, { amenityIds: [retired] });
        expect(gone.error?.code).toBe('VALIDATION_ERROR');
        expect(await snapshot()).toEqual(before);

        // One that was retired after the group had it stays.
        await db.update(amenities).set({ deletedAt: new Date() }).where(eq(amenities.id, grill));
        expect(
            (await patch(group.id, { name: 'X' }, { amenityIds: [grill] })).error
        ).toBeUndefined();
        const cleared = await patch(group.id, { version: 2 }, { amenityIds: [] });
        expect(cleared.data).toMatchObject({ amenityIds: [], group: { version: 3 } });
    });
});

describe('reorder and setUnitNoun', () => {
    const reorder = (groupIds: readonly string[]) =>
        service.reorder({ actor: owner, accommodationId: ids.accommodationId, groupIds });

    it('orders every live group, and refuses a list that is not all of them once', async () => {
        const a = (await created({ name: 'A', unitCount: 1 })).group.id;
        const b = (await created({ name: 'B', unitCount: 1 })).group.id;
        const before = await snapshot();
        for (const wrong of [[a], [a, a], [a, b, b], [a, crypto.randomUUID()]]) {
            expect((await reorder(wrong)).error?.code).toBe('VALIDATION_ERROR');
        }
        expect(await snapshot()).toEqual(before);

        expect((await reorder([b, a])).data).toEqual({ groupIds: [b, a] });
        expect((await snapshot()).groups.map(({ id }) => id)).toEqual([b, a]);
    });

    it('changes the word and leaves the names of the units', async () => {
        await created({ unitCount: 1 });
        const input = { actor: owner, accommodationId: ids.accommodationId } as const;
        expect((await service.setUnitNoun({ ...input, unitNoun: 'HOUSE' })).data).toEqual({
            unitNoun: 'HOUSE'
        });
        const { listing, units } = await snapshot();
        expect(listing[0]?.unitNoun).toBe('HOUSE');
        expect(units[0]?.name).toBe('Cabaña 1');

        await setFamily('SINGLE');
        const refused = await service.setUnitNoun({ ...input, unitNoun: 'CABIN' });
        expect(refused.error?.code).toBe('FAMILY_HAS_NO_UNITS');
    });
});
