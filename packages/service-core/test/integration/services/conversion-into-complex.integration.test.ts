/**
 * HOS-55 U13.12 — common listings added to a complex that already exists (AC-18.19), against
 * PostgreSQL: nothing the complex has changes. Which units are published is tested on the
 * production ports, in `apps/api/test/integration/listing-publication/`.
 */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationMedia,
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    eq,
    sql
} from '@repo/db';
import { type ConversionPlan, OccupancySourceEnum, ServiceErrorCode } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { suspendLegacyUnitUniques } from '../../../../db/test/integration/helpers/drop-legacy-unit-uniques';
import { APPLY_CONVERSION_STEPS } from '../../../src/services/accommodation-conversion';
import { arrange, expectRefused, setListing } from './apply-conversion.helpers';
import { cleanRelated, readEverything, trackRelated } from './conversion-related.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

let restoreIndexes: () => Promise<void>;
beforeAll(async () => {
    restoreIndexes = await suspendLegacyUnitUniques({ db: getServiceTestDb() });
});
afterEach(cleanRelated);
afterAll(async () => {
    await restoreIndexes();
    await closeServiceTestPool();
});

type Row = Record<string, unknown>;

/** A calendar, its export link and an occupied day, of a unit or of a common listing. */
async function addCalendar(accommodationId: string, unitId: string | null) {
    const db = getServiceTestDb();
    const [listing] = await db
        .select({ ownerId: accommodations.ownerId })
        .from(accommodations)
        .where(eq(accommodations.id, accommodationId));
    const ownerId = listing?.ownerId as string;
    const place = { accommodationId, unitId };
    await db.insert(accommodationCalendarSync).values({
        ...place,
        provider: OccupancySourceEnum.AIRBNB,
        feedDigest: crypto.randomUUID(),
        accessTokenCiphertext: `secret-${crypto.randomUUID()}`,
        accessTokenIv: 'iv',
        accessTokenAuthTag: 'tag',
        createdById: ownerId
    });
    await db
        .insert(accommodationCalendarExport)
        .values({ ...place, ownerId, tokenDigest: `digest-${crypto.randomUUID()}` });
    await db.insert(accommodationOccupancy).values({
        ...place,
        date: '2030-02-10',
        source: OccupancySourceEnum.MANUAL,
        createdById: ownerId
    });
}

/** Turns a common listing into a complex of two groups with three units each, with calendars. */
async function makeComplex(accommodationId: string) {
    const db = getServiceTestDb();
    await setListing(accommodationId, { family: 'COMPLEX', type: 'CABIN', unitNoun: 'CABIN' });
    const groups = await db
        .insert(accommodationUnitGroups)
        .values(
            [0, 1].map((sortOrder) => ({
                accommodationId,
                name: `Grupo ${sortOrder}`,
                priceMinor: 500_000 + sortOrder,
                capacity: 4,
                bedrooms: 1,
                bathrooms: 1,
                sortOrder
            }))
        )
        .returning({ id: accommodationUnitGroups.id });
    for (const [index, { id: unitGroupId }] of groups.entries()) {
        await db.insert(accommodationMedia).values({
            accommodationId,
            unitGroupId,
            url: `https://example.com/${crypto.randomUUID()}.jpg`,
            moderationState: 'APPROVED',
            sortOrder: 0
        });
        const units = await db
            .insert(accommodationUnits)
            .values(
                [0, 1, 2].map((place) => ({
                    accommodationId,
                    unitGroupId,
                    name: `Unidad ${index * 3 + place + 1}`,
                    sortOrder: index * 3 + place
                }))
            )
            .returning({ id: accommodationUnits.id });
        for (const { id } of units) await addCalendar(accommodationId, id);
    }
    return groups.map(({ id }) => id) as [string, string];
}

/** A complex of six units and one common listing, whose merge is accepted. */
async function complexAndOne(
    choose?: (plan: ConversionPlan, groupIds: [string, string]) => ConversionPlan
) {
    let groupIds: [string, string] | undefined;
    const merge = await arrange({
        kind: 'MERGE',
        prepare: async (ids) => {
            trackRelated(ids);
            groupIds = await makeComplex(ids[0] as string);
            await addCalendar(ids[1] as string, null);
        },
        choose: (plan) => choose?.(plan, groupIds as [string, string]) ?? plan
    });
    return {
        ...merge,
        groupIds: groupIds as [string, string],
        ids: [merge.targetId, merge.sourceId]
    };
}

const groupsOf = async (id: string): Promise<Row[]> => {
    const { rows } = await getServiceTestDb().execute(
        sql`SELECT * FROM accommodation_unit_group WHERE accommodation_id = ${id} ORDER BY sort_order`
    );
    return rows as Row[];
};

/** The proposal, with its unit in a group the complex has and its photos in the gallery. */
const intoGroup =
    (index: 0 | 1) =>
    (plan: ConversionPlan, groupIds: [string, string]): ConversionPlan => ({
        ...plan,
        groups: [],
        existingGroupIds: [groupIds[index]] as ConversionPlan['existingGroupIds'],
        amenities: plan.amenities.filter(({ scope }) => scope === 'ALL'),
        units: plan.units.map((unit) => ({
            ...unit,
            groupId: groupIds[index] as typeof unit.groupId
        })),
        photos: plan.photos.map(({ photoId }) => ({ destination: 'GENERAL', photoId }))
    });

/** What a complex works out from its units, or records of the conversion itself. */
const DERIVED = ['price', 'extra_info', 'updated_at', 'updated_by_id', 'family_data'];
const without = (row: Row | undefined, columns: readonly string[]) =>
    Object.fromEntries(Object.entries(row ?? {}).filter(([name]) => !columns.includes(name)));

describe('a common listing added to a complex of six units', () => {
    it('makes seven, and every row the complex had is the same (AC-18.19)', async () => {
        const merge = await complexAndOne();
        const before = await readEverything([merge.targetId]);

        const applied = await merge.apply();

        expect(applied.status).toBe('APPLIED');
        const after = await readEverything([merge.targetId]);
        expect(after['accommodation_unit.accommodation_id']).toHaveLength(7);
        for (const [table, added] of [
            ['accommodation_unit_group', 1],
            ['accommodation_unit', 1],
            ['accommodation_calendar_sync', 1],
            ['accommodation_calendar_export', 1],
            ['accommodation_occupancy', 1],
            ['accommodation_media', 1]
        ] as const) {
            const key = `${table}.accommodation_id`;
            const old = before[key] ?? [];
            expect(old.length, table).toBeGreaterThan(0);
            expect(after[key], table).toEqual(expect.arrayContaining(old));
            expect(after[key], table).toHaveLength(old.length + added);
        }
        expect(without(after.accommodations?.[0], DERIVED)).toEqual(
            without(before.accommodations?.[0], DERIVED)
        );
    });

    it('goes last, in a new group with its data and its calendar', async () => {
        const merge = await complexAndOne();
        await merge.apply();
        const groups = await groupsOf(merge.targetId);
        expect(groups.map(({ sort_order }) => sort_order)).toEqual([0, 1, 2]);
        expect(groups[2]).toMatchObject({ price_minor: 100_000, capacity: 2, currency: 'ARS' });
        const { rows } = await getServiceTestDb().execute(sql`
            SELECT u.sort_order, u.status, u.unit_group_id,
                   (SELECT count(*)::int FROM accommodation_calendar_sync c
                    WHERE c.unit_id = u.id) AS calendars
            FROM accommodation_unit u WHERE u.accommodation_id = ${merge.targetId}
            ORDER BY u.sort_order DESC LIMIT 1`);
        expect(rows).toEqual([
            { sort_order: 6, status: 'DRAFT', unit_group_id: groups[2]?.id, calendars: 1 }
        ]);
    });

    it('in a group it already has, changes neither its price nor its data', async () => {
        const merge = await complexAndOne(intoGroup(1));
        const before = await groupsOf(merge.targetId);
        await merge.apply();
        expect(await groupsOf(merge.targetId)).toEqual(before);
        const units = await getServiceTestDb()
            .select()
            .from(accommodationUnits)
            .where(eq(accommodationUnits.unitGroupId, merge.groupIds[1]));
        expect(units).toHaveLength(4);
    });

    it.each(
        APPLY_CONVERSION_STEPS.map(({ name }) => name)
    )('is left exactly as it was by an error after the step %s', async (failing) => {
        const merge = await complexAndOne();
        const before = await readEverything(merge.ids);
        const conversion = await merge.read();
        await expect(
            merge.apply({
                steps: APPLY_CONVERSION_STEPS.map((step) =>
                    step.name === failing
                        ? {
                              name: step.name,
                              run: async (ctx) => {
                                  await step.run(ctx);
                                  throw new Error(`Injected in ${failing}`);
                              }
                          }
                        : step
                )
            })
        ).rejects.toThrow(`Injected in ${failing}`);
        expect(await readEverything(merge.ids)).toEqual(before);
        expect(await merge.read()).toEqual(conversion);
    });

    it('is refused when a unit was added after the owner accepted', async () => {
        const merge = await complexAndOne();
        await getServiceTestDb().insert(accommodationUnits).values({
            accommodationId: merge.targetId,
            unitGroupId: merge.groupIds[0],
            name: 'Unidad nueva',
            sortOrder: 9
        });
        const before = await readEverything(merge.ids);
        await expect(merge.apply()).rejects.toMatchObject({
            code: ServiceErrorCode.CONVERSION_STALE
        });
        // It goes back to the admin, and the listings stay as they were.
        expect((await merge.read()).conversion.status).toBe('PREPARED');
        expect((await readEverything(merge.ids))['accommodation_unit.accommodation_id']).toEqual(
            before['accommodation_unit.accommodation_id']
        );
    });
});

describe('one listing that is converted alone', () => {
    it('is refused when it became a complex in the meantime', async () => {
        const world = await arrange();
        trackRelated([world.targetId]);
        await makeComplex(world.targetId);
        await expectRefused(world, {
            code: ServiceErrorCode.CONVERSION_SOURCES_INVALID,
            details: { reason: 'NOT_SINGLE' }
        });
    });
});

describe('the texts of three common listings', () => {
    it('are the chosen ones, with their translations, at the same address', async () => {
        const [name, summary] = [
            { es: 'Uno', en: 'One', pt: 'Um' },
            { es: 'R', en: 'S', pt: 'T' }
        ];
        const merge = await arrange({
            kind: 'MERGE',
            origins: 2,
            prepare: async (ids) => {
                trackRelated(ids);
                await setListing(ids[1] as string, { name: 'Uno', nameI18n: name } as never);
                await setListing(ids[2] as string, { summary: 'R', summaryI18n: summary } as never);
            },
            choose: (plan) => ({
                ...plan,
                texts: {
                    ...plan.texts,
                    name: plan.units[1]?.sourceListingId ?? plan.texts.name,
                    summary: plan.units[2]?.sourceListingId ?? plan.texts.summary
                }
            })
        });
        const listing = async () =>
            (await merge.read()).listings.find(({ id }) => id === merge.targetId);
        const before = await listing();
        await merge.apply();
        expect(await listing()).toMatchObject({
            name: 'Uno',
            nameI18n: name,
            summary: 'R',
            summaryI18n: summary,
            description: before?.description,
            slug: before?.slug
        });
    });
});
