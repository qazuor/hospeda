/**
 * HOS-55 U13.9 — merging listings passes their calendars to the units (AC-18.7), against
 * PostgreSQL. What the calendar apps read and the race with a real sync are in
 * `apps/api/test/integration/listing-publication/apply-merge.integration.test.ts`.
 */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationOccupancy,
    accommodationOccupancyModel,
    asc,
    eq,
    inArray
} from '@repo/db';
import { OccupancySourceEnum, ServiceErrorCode } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { suspendLegacyUnitUniques } from '../../../../db/test/integration/helpers/drop-legacy-unit-uniques';
import { AccommodationConversionService } from '../../../src/services/accommodation-conversion';
import { extractPostgresErrorCause } from '../../../src/utils/postgres-error-cause';
import { flagsOn, seedListing } from './accommodation-conversion.helpers';
import {
    arrange,
    cleanConversions,
    expectRefused,
    MERGE_STEPS,
    service
} from './apply-conversion.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

const { AIRBNB, GOOGLE_CALENDAR, MANUAL } = OccupancySourceEnum;
const DAY = '2030-02-10';
const OLD_SCOPE = crypto.randomUUID();
let restoreIndexes: () => Promise<void>;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeAll(async () => {
    restoreIndexes = await suspendLegacyUnitUniques({ db: getServiceTestDb() });
});
beforeEach(() => {
    fetchSpy = vi.fn(async () => {
        throw new Error('No provider may be called');
    });
    vi.stubGlobal('fetch', fetchSpy);
});
afterEach(async () => {
    vi.unstubAllGlobals();
    await cleanConversions();
});
afterAll(async () => {
    await restoreIndexes();
    await closeServiceTestPool();
});

const connection = (
    accommodationId: string,
    createdById: string,
    values: Partial<typeof accommodationCalendarSync.$inferInsert> = {}
) => ({
    accommodationId,
    provider: AIRBNB,
    feedDigest: crypto.randomUUID(),
    accessTokenCiphertext: `secret-${accommodationId}`,
    accessTokenIv: crypto.randomUUID(),
    accessTokenAuthTag: 'tag',
    createdById,
    ...values
});

/** Airbnb, Google, an export link and the same two days in every listing. */
const withCalendars = (ownerId: () => string) => async (ids: readonly string[]) => {
    const db = getServiceTestDb();
    const createdById = ownerId();
    for (const [index, id] of ids.entries()) {
        await db
            .insert(accommodationCalendarSync)
            .values([
                connection(id, createdById),
                connection(id, createdById, { provider: GOOGLE_CALENDAR, isActive: index !== 2 })
            ]);
        await db.insert(accommodationCalendarExport).values({
            accommodationId: id,
            ownerId: createdById,
            tokenDigest: `digest-${id}`,
            // The last one already was converted once: its events were published with this scope.
            uidScope: index === 2 ? OLD_SCOPE : null
        });
        await db.insert(accommodationOccupancy).values(
            [MANUAL, AIRBNB].map((source) => ({
                accommodationId: id,
                date: DAY,
                source,
                createdById,
                note: `note of ${id}`
            }))
        );
    }
};

/** Three listings of one owner with calendars, and a fourth one out of the merge. */
async function threeListings(
    prepare: (ids: readonly string[], ownerId: string) => Promise<void> = async () => undefined
) {
    const db = getServiceTestDb();
    const { ownerId } = await arrange();
    const world = await arrange({
        kind: 'MERGE',
        origins: 2,
        ownerId,
        prepare: async (ids) => {
            await withCalendars(() => ownerId)(ids);
            await prepare(ids, ownerId);
        }
    });
    const [other] = (await world.read()).listings.filter(
        ({ id }) => ![world.targetId, ...world.sourceIds].includes(id)
    );
    const otherId = other?.id ?? '';
    await withCalendars(() => ownerId)([otherId]);
    return { ...world, db, ids: [world.targetId, ...world.sourceIds], otherId };
}

const calendarsOf = async (ids: readonly string[]) => {
    const db = getServiceTestDb();
    return {
        connections: await db
            .select()
            .from(accommodationCalendarSync)
            .where(inArray(accommodationCalendarSync.accommodationId, [...ids]))
            .orderBy(asc(accommodationCalendarSync.id)),
        exports: await db
            .select()
            .from(accommodationCalendarExport)
            .where(inArray(accommodationCalendarExport.accommodationId, [...ids]))
            .orderBy(asc(accommodationCalendarExport.id)),
        days: await db
            .select()
            .from(accommodationOccupancy)
            .where(inArray(accommodationOccupancy.accommodationId, [...ids]))
            .orderBy(asc(accommodationOccupancy.id))
    };
};

describe('merging three listings', () => {
    it('passes each row to the unit of its listing and changes nothing else of it (AC-18.7)', async () => {
        const world = await threeListings();
        const before = await calendarsOf(world.ids);
        const other = await calendarsOf([world.otherId]);

        const { result, snapshot } = await world.apply({ steps: MERGE_STEPS });

        const { units } = await world.read();
        const { units: planned } = (await world.read()).conversion.plan as {
            units: { id: string; sourceListingId: string }[];
        };
        expect(units).toHaveLength(3);
        const unitOf = (listingId: string) =>
            planned.find(({ sourceListingId }) => sourceListingId === listingId)?.id;
        const moved = <T extends { accommodationId: string }>(rows: readonly T[]) =>
            rows.map((row) => ({
                ...row,
                accommodationId: world.targetId,
                unitId: unitOf(row.accommodationId),
                updatedAt: expect.any(Date)
            }));
        expect(await calendarsOf(world.ids)).toEqual({
            connections: moved(before.connections),
            exports: moved(before.exports).map((row, index) => ({
                ...row,
                uidScope: before.exports[index]?.uidScope ?? before.exports[index]?.accommodationId
            })),
            days: moved(before.days)
        });
        expect(before.exports.map(({ uidScope }) => uidScope)).toContain(OLD_SCOPE);
        expect(await calendarsOf([world.otherId])).toEqual(other);
        expect(result).toMatchObject({ calendars: 6, calendarExports: 3, occupiedDays: 6 });
        // With this copy each row can go back to where it was.
        const { calendars } = (snapshot as { moved: { calendars: Record<string, unknown>[] } })
            .moved;
        for (const id of world.ids) {
            const own = (rows: readonly { id: string; accommodationId: string }[]) =>
                rows.filter((row) => row.accommodationId === id).map((row) => row.id);
            const copy = calendars.find(({ listingId }) => listingId === id);
            expect(copy?.unitId).toBe(unitOf(id));
            expect((copy?.connectionIds as string[]).sort()).toEqual(own(before.connections));
            expect(copy?.exportIds).toEqual(own(before.exports));
            expect((copy?.occupancyIds as string[]).sort()).toEqual(own(before.days));
        }
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('a later sync of one unit does not touch the others', async () => {
        const world = await threeListings();
        await world.apply({ steps: MERGE_STEPS });
        const { days } = await calendarsOf([world.targetId]);
        const unitId = days[0]?.unitId ?? '';

        await accommodationOccupancyModel.replaceFutureSyncOccupancy({
            accommodationId: world.targetId,
            unitId,
            source: AIRBNB,
            fromDate: '2030-01-01',
            rows: [{ date: '2030-03-01', externalEventId: 'new' }],
            createdById: world.ownerId
        });

        const after = await calendarsOf([world.targetId]);
        const othersOf = (rows: typeof days) => rows.filter((row) => row.unitId !== unitId);
        expect(othersOf(after.days)).toEqual(othersOf(days));
        expect(
            after.days
                .filter((row) => row.unitId === unitId)
                .map(({ source, date }) => `${source} ${date}`)
                .sort()
        ).toEqual([`${AIRBNB} 2030-03-01`, `${MANUAL} ${DAY}`]);
    });

    it('leaves a connection that waits for its revocation where it is', async () => {
        const world = await threeListings(async ([, , last], ownerId) => {
            await getServiceTestDb()
                .insert(accommodationCalendarSync)
                .values(
                    connection(last ?? '', ownerId, {
                        provider: OccupancySourceEnum.BOOKING,
                        remoteDeletionPendingAt: new Date()
                    })
                );
        });
        await world.apply({ steps: MERGE_STEPS });
        expect((await calendarsOf(world.sourceIds)).connections).toMatchObject([
            { accommodationId: world.sourceIds[1], provider: 'BOOKING', unitId: null }
        ]);
    });
});

describe('one calendar connected twice', () => {
    const FEED = 'f'.repeat(64);
    const setFeed = (
        accommodationId: string,
        values: Partial<typeof accommodationCalendarSync.$inferInsert> = {}
    ) =>
        getServiceTestDb()
            .update(accommodationCalendarSync)
            .set({ feedDigest: FEED, ...values })
            .where(eq(accommodationCalendarSync.accommodationId, accommodationId));
    const preview = (world: {
        admin: Awaited<ReturnType<typeof arrange>>['admin'];
        conversionId: string;
    }) =>
        new AccommodationConversionService({
            flags: flagsOn,
            readUnitLimit: async () => 10,
            readPhotoCaps: async () => ({ gallery: 15, unitGroup: 5 })
        }).preview({ actor: world.admin, conversionId: world.conversionId });

    it('in two origins is an impediment with a name, and applying it changes nothing', async () => {
        const db = getServiceTestDb();
        const world = await arrange({
            kind: 'MERGE',
            origins: 2,
            prepare: async (ids) => {
                for (const id of ids) {
                    const { ownerId } = (await db.query.accommodations.findFirst({
                        where: (table, { eq: is }) => is(table.id, id)
                    })) as { ownerId: string };
                    await db.insert(accommodationCalendarSync).values(connection(id, ownerId));
                }
            }
        });
        expect((await preview(world)).preview.impediments).toEqual([]);
        for (const id of world.sourceIds) await setFeed(id);

        const listingIds = [...world.sourceIds].sort();
        const details = { listingIds, unitName: null, listingName: 'Seed Listing' };
        const shown = await preview(world);
        expect(shown.preview.impediments).toEqual([
            { code: 'CALENDAR_ALREADY_CONNECTED', listingIds, details }
        ]);
        expect(JSON.stringify(shown)).not.toContain(FEED);
        const refusal = { code: ServiceErrorCode.CALENDAR_ALREADY_CONNECTED, details };
        const before = await calendarsOf([world.targetId, ...world.sourceIds]);
        await expectRefused(world, refusal, { steps: MERGE_STEPS });
        expect(await calendarsOf([world.targetId, ...world.sourceIds])).toEqual(before);

        // An inactive one reads nothing, so it does not count.
        await setFeed(world.sourceIds[0] ?? '', { isActive: false });
        expect((await preview(world)).preview.impediments).toEqual([]);
        await world.apply({ steps: MERGE_STEPS });
    });

    it('stops the sending too', async () => {
        const { ownerId, admin, targetId } = await arrange();
        const db = getServiceTestDb();
        const place = (await db.query.accommodations.findFirst({
            where: (table, { eq: is }) => is(table.id, targetId)
        })) as { destinationId: string };
        const ids = [
            await seedListing(db, { ownerId, ...place, publicationStatus: 'DRAFT' as never }),
            await seedListing(db, { ownerId, ...place, publicationStatus: 'DRAFT' as never })
        ];
        await db
            .insert(accommodationCalendarSync)
            .values(ids.map((id) => connection(id, ownerId, { feedDigest: FEED })));
        const { conversion } = await service.requestConversion({
            actor: admin,
            input: {
                kind: 'MERGE',
                targetId: ids[0],
                sourceIds: [ids[1]],
                targetFamily: 'COMPLEX'
            }
        });
        const conversionId = conversion.id;
        const plan = await service.propose({ actor: admin, conversionId });
        await service.savePlan({ actor: admin, conversionId, input: { plan } });
        await expect(service.send({ actor: admin, conversionId })).rejects.toMatchObject({
            code: ServiceErrorCode.CALENDAR_ALREADY_CONNECTED
        });
    });

    it('in a listing out of the merge is refused when it is applied, and nothing changes', async () => {
        const world = await threeListings();
        await setFeed(world.otherId, { feedDigest: 'e'.repeat(64) });
        await setFeed(world.sourceIds[1] ?? '', { feedDigest: 'e'.repeat(64), isActive: true });
        // Both connections of a listing got the digest: only one of each stays active.
        for (const id of [world.otherId, world.sourceIds[1] ?? '']) {
            const { connections } = await calendarsOf([id]);
            await getServiceTestDb()
                .update(accommodationCalendarSync)
                .set({ isActive: false })
                .where(eq(accommodationCalendarSync.id, connections[0]?.id ?? ''));
        }
        const before = await calendarsOf([...world.ids, world.otherId]);
        await expectRefused(
            world,
            {
                code: ServiceErrorCode.CALENDAR_ALREADY_CONNECTED,
                details: { unitName: null, listingName: 'Seed Listing' }
            },
            { steps: MERGE_STEPS }
        );
        expect(await calendarsOf([...world.ids, world.otherId])).toEqual(before);
    });
});

describe('a database that still has the indexes that predate the units', () => {
    it('refuses the merge whole when two listings use the same provider', async () => {
        const world = await threeListings();
        const before = await calendarsOf(world.ids);
        const db = getServiceTestDb();
        // The connections alone: two listings with one same day of one source would fail as well.
        await db.delete(accommodationOccupancy);
        const days = (await calendarsOf(world.ids)).days;
        await restoreIndexes();
        try {
            const error = await world.apply({ steps: MERGE_STEPS }).catch((cause) => cause);
            expect(extractPostgresErrorCause(error)).toMatchObject({
                code: '23505',
                constraint: 'accommodationCalendarSync_accommodationId_provider_uq'
            });
            expect(await calendarsOf(world.ids)).toEqual({ ...before, days });
            expect((await world.read()).conversion.status).toBe('ACCEPTED');
        } finally {
            restoreIndexes = await suspendLegacyUnitUniques({ db });
        }
    });
});
