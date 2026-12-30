/**
 * Which units of a merge are published, on the production ports (HOS-4060, AC-18.11, AC-18.19):
 * what the preview announced is what the application leaves.
 */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodations,
    accommodationUnits,
    eq,
    getDb
} from '@repo/db';
import { DRAFT_DESCRIPTION_PLACEHOLDER, PublicationStatusEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { allowSeveralUnits } from '../calendar-sync/unit-calendars.helpers';
import {
    acceptedConversion,
    addPrivateRows,
    calendarOf,
    commonListing,
    listingRow,
    NOW,
    ownerWithUnits,
    unitsOf
} from './apply-conversion.helpers';
import { ensureAccommodationCatalog } from './publication-routes.helpers';
import { seedUnits } from './unit-publication.helpers';

const { DRAFT, PUBLISHED, UNPUBLISHED_BY_BILLING } = PublicationStatusEnum;
let restoreIndexes: () => Promise<void>;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock: { now: () => NOW } });
    restoreIndexes = await allowSeveralUnits();
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
});
afterEach(() => testDb.clean());
afterAll(async () => {
    await restoreIndexes();
    await testDb.teardown();
});

const onDay = (day: number) => new Date(Date.UTC(2026, 1, day));
type Status = PublicationStatusEnum;

/** Every listing of the owner in one place: only then can they be merged. */
async function inOnePlace(ownerId: string, targetId: string) {
    const { destinationId } = await listingRow(targetId);
    await getDb()
        .update(accommodations)
        .set({ destinationId, location: { street: 'San Martin', number: '100' } as never })
        .where(eq(accommodations.ownerId, ownerId));
}

/** Common listings first published on these days of February, merged into the first one. */
async function mergeCommon(ownerId: string, origins: readonly (readonly [Status, number])[]) {
    const ids: string[] = [];
    for (const [status, day] of origins) ids.push(await commonListing(ownerId, status, onDay(day)));
    const [targetId = '', ...sourceIds] = ids;
    await inOnePlace(ownerId, targetId);
    return { ...(await acceptedConversion(ownerId, targetId, {}, sourceIds)), targetId, ids };
}

/** A complex of six units, published if it is, and one older common listing that joins it. */
async function joinComplex(
    ownerId: string,
    { complex = PUBLISHED, origin = PUBLISHED }: { complex?: Status; origin?: Status } = {}
) {
    const seeded = await seedUnits({ ownerId, published: 6, complete: true, status: complex });
    if (complex !== PUBLISHED) {
        await getDb()
            .update(accommodationUnits)
            .set(
                complex === UNPUBLISHED_BY_BILLING
                    ? { status: 'STORED', storedAt: NOW }
                    : { status: 'DRAFT' }
            )
            .where(eq(accommodationUnits.accommodationId, seeded.listingId));
    }
    const sourceId = await commonListing(ownerId, origin, new Date('2020-01-01T00:00:00.000Z'));
    await inOnePlace(ownerId, seeded.listingId);
    const accept = () => acceptedConversion(ownerId, seeded.listingId, {}, [sourceId]);
    return { ...seeded, sourceId, accept };
}

const statusById = async (listingId: string) =>
    Object.fromEntries((await unitsOf(listingId)).map(({ id, status }) => [id, status]));

/** Applies it, and answers what the preview had said of its units next to what they are. */
async function applyAsPreviewed(
    world: Awaited<ReturnType<typeof acceptedConversion>>,
    listingId: string,
    cap: number
) {
    const announced = Object.fromEntries(
        (await world.preview(cap)).plan.units.map(({ id, status }) => [id, status])
    );
    await world.apply();
    const all = await statusById(listingId);
    const written = Object.fromEntries(Object.keys(announced).map((id) => [id, all[id]]));
    expect(written).toEqual(announced);
    return written;
}

describe('listings that are merged into a common one', () => {
    it('five published with a cap of two: the two oldest are published (AC-18.11)', async () => {
        const ownerId = await ownerWithUnits(2);
        const world = await mergeCommon(ownerId, [
            [PUBLISHED, 5],
            [PUBLISHED, 2],
            [PUBLISHED, 4],
            [PUBLISHED, 1],
            [PUBLISHED, 3]
        ]);
        const written = await applyAsPreviewed(world, world.targetId, 2);
        expect(world.ids.map((id) => written[world.unitOf(id)])).toEqual([
            'STORED',
            'PUBLISHED',
            'STORED',
            'PUBLISHED',
            'STORED'
        ]);
        expect((await listingRow(world.targetId)).publicationStatus).toBe(PUBLISHED);
    });

    it('three with room for all are three published units, with nothing left behind', async () => {
        const ownerId = await ownerWithUnits(3);
        const world = await mergeCommon(ownerId, [
            [PUBLISHED, 1],
            [PUBLISHED, 2],
            [PUBLISHED, 3]
        ]);
        expect(Object.values(await applyAsPreviewed(world, world.targetId, 3))).toEqual([
            'PUBLISHED',
            'PUBLISHED',
            'PUBLISHED'
        ]);
        for (const id of world.ids.slice(1))
            expect((await listingRow(id)).deletedAt).not.toBeNull();
    });

    it('a draft stays a draft, and one without coverage only takes a free place', async () => {
        for (const [cap, uncovered] of [
            [1, 'STORED'],
            [2, 'PUBLISHED']
        ] as const) {
            const ownerId = await ownerWithUnits(cap);
            const world = await mergeCommon(ownerId, [
                [PUBLISHED, 9],
                [DRAFT, 1],
                [UNPUBLISHED_BY_BILLING, 2]
            ]);
            const written = await applyAsPreviewed(world, world.targetId, cap);
            expect(world.ids.map((id) => written[world.unitOf(id)])).toEqual([
                'PUBLISHED',
                'DRAFT',
                uncovered
            ]);
        }
    });

    it('the units of another complex of the owner use places', async () => {
        const ownerId = await ownerWithUnits(3);
        const other = await seedUnits({ ownerId, published: 2 });
        const world = await mergeCommon(ownerId, [
            [PUBLISHED, 2],
            [PUBLISHED, 1]
        ]);
        const written = await applyAsPreviewed(world, world.targetId, 3);
        expect(world.ids.map((id) => written[world.unitOf(id)])).toEqual(['STORED', 'PUBLISHED']);
        expect(Object.values(await statusById(other.listingId))).toEqual([
            'PUBLISHED',
            'PUBLISHED'
        ]);
    });
});

describe('one listing that joins a complex of six', () => {
    it.each([
        [7, 'PUBLISHED'],
        [6, 'STORED']
    ])('with a cap of %i its unit ends %s, and the six do not change (AC-18.19)', async (cap, status) => {
        const ownerId = await ownerWithUnits(cap);
        const { listingId, sourceId, published, accept } = await joinComplex(ownerId);
        for (const unitId of published) {
            const place = { accommodationId: listingId, unitId };
            await getDb()
                .insert(accommodationCalendarSync)
                .values({
                    ...place,
                    provider: 'AIRBNB',
                    feedDigest: crypto.randomUUID(),
                    accessTokenCiphertext: `secret-${unitId}`,
                    accessTokenIv: 'iv',
                    accessTokenAuthTag: 'tag',
                    createdById: ownerId
                } as never);
            await getDb()
                .insert(accommodationCalendarExport)
                .values({ ...place, ownerId, tokenDigest: `digest-${unitId}` });
        }
        await addPrivateRows(ownerId, sourceId);
        const before = await unitsOf(listingId);
        const calendar = await calendarOf(listingId);
        expect([calendar.connections.length, calendar.exports.length]).toEqual([6, 6]);
        const written = await applyAsPreviewed(await accept(), listingId, cap);

        expect(Object.values(written)).toEqual([status]);
        const after = await unitsOf(listingId);
        expect(after).toHaveLength(7);
        expect(after).toEqual(expect.arrayContaining(before));
        const moved = await calendarOf(listingId);
        for (const table of ['connections', 'exports', 'photos'] as const) {
            const kept: readonly unknown[] = calendar[table];
            expect(moved[table], table).toEqual(expect.arrayContaining([...kept]));
        }
        expect([moved.connections.length, moved.exports.length]).toEqual([7, 7]);
        expect((await listingRow(listingId)).publicationStatus).toBe(PUBLISHED);
    });

    it('is stored when another complex of the owner uses the place', async () => {
        const ownerId = await ownerWithUnits(7);
        const other = await seedUnits({ ownerId, published: 1 });
        const { listingId, accept } = await joinComplex(ownerId);
        expect(Object.values(await applyAsPreviewed(await accept(), listingId, 7))).toEqual([
            'STORED'
        ]);
        expect(Object.values(await statusById(other.listingId))).toEqual(['PUBLISHED']);
    });

    it.each([
        [DRAFT, PUBLISHED],
        [PUBLISHED, DRAFT]
    ])('a complex %s and a listing %s: the unit is a draft', async (complex, origin) => {
        const ownerId = await ownerWithUnits(9);
        const { listingId, accept } = await joinComplex(ownerId, { complex, origin });
        expect(Object.values(await applyAsPreviewed(await accept(), listingId, 9))).toEqual([
            'DRAFT'
        ]);
        expect((await listingRow(listingId)).publicationStatus).toBe(complex);
    });
});

describe('a complex the plan had hidden', () => {
    const update = (id: string, values: Partial<typeof accommodations.$inferInsert>) =>
        getDb().update(accommodations).set(values).where(eq(accommodations.id, id));

    it.each<
        [
            string,
            (ids: { complex: string; origin: string; other: string }) => Promise<unknown>,
            Status,
            string
        ]
    >([
        ['has everything', async () => undefined, PUBLISHED, 'PUBLISHED'],
        [
            'lacks its description',
            ({ complex }) => update(complex, { description: DRAFT_DESCRIPTION_PLACEHOLDER }),
            UNPUBLISHED_BY_BILLING,
            'STORED'
        ],
        [
            'shares its address with another published listing',
            async ({ complex, other }) => {
                await update(complex, { locationKey: 'same' });
                await update(other, { locationKey: 'same' });
            },
            UNPUBLISHED_BY_BILLING,
            'STORED'
        ],
        [
            'shares its address with the listing that joins it',
            async ({ complex, origin }) => {
                await update(complex, { locationKey: 'same' });
                await update(origin, { locationKey: 'same' });
            },
            PUBLISHED,
            'PUBLISHED'
        ]
    ])('and that %s: it ends as the preview said', async (_case, prepare, status, unit) => {
        const ownerId = await ownerWithUnits(3);
        const { listingId, sourceId, accept } = await joinComplex(ownerId, {
            complex: UNPUBLISHED_BY_BILLING
        });
        await prepare({
            complex: listingId,
            origin: sourceId,
            other: await commonListing(ownerId, PUBLISHED)
        });
        const written = await applyAsPreviewed(await accept(), listingId, 3);
        expect(Object.values(written)).toEqual([unit]);
        expect((await listingRow(listingId)).publicationStatus).toBe(status);
        // The ones that were stored do not come back with the merge.
        const rest = Object.entries(await statusById(listingId)).filter(([id]) => !(id in written));
        expect(rest.map(([, one]) => one)).toEqual(Array(6).fill('STORED'));
    });
});
