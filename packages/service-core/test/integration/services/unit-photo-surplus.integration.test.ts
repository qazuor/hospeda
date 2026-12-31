/**
 * The unit group photos over a smaller plan on a real database (HOS-55, AC-16.10): the first ones
 * of each group stay, the rest are archived and nothing is deleted; restoring is capped per group.
 * The services open their own transactions, so the rows are committed and deleted afterwards.
 */
import {
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    and,
    asc,
    destinations,
    domainEvent,
    eq,
    inArray,
    isNull,
    sql,
    users
} from '@repo/db';
import { PermissionEnum, ServiceErrorCode, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import {
    AccommodationUnitGroupMediaService,
    AccommodationUnitReadService,
    archiveUnitPhotoSurplus
} from '../../../src/services/accommodation-unit';
import type { Actor } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation } from './helpers';

const url = (name: string) => `https://cdn.example.com/hos55/surplus/${name}.jpg`;
const nameOf = (value: string) => value.replace(/^.*\/(.*)\.jpg$/, '$1');

let photos: AccommodationUnitGroupMediaService;
let reads: AccommodationUnitReadService;
let listings: AccommodationService;
let ids: Awaited<ReturnType<typeof seedAccommodation>>;
let owner: Actor;
let groupId: string;
let otherGroupId: string;

/** The photos of the listing in one state as names in order; `null` is the general gallery. */
async function gallery(
    unitGroupId: string | null,
    state: 'visible' | 'archived' = 'visible'
): Promise<string[]> {
    const rows = await getServiceTestDb()
        .select()
        .from(accommodationMedia)
        .where(
            and(
                eq(accommodationMedia.accommodationId, ids.accommodationId),
                unitGroupId
                    ? eq(accommodationMedia.unitGroupId, unitGroupId)
                    : isNull(accommodationMedia.unitGroupId),
                eq(accommodationMedia.state, state),
                isNull(accommodationMedia.deletedAt)
            )
        )
        .orderBy(asc(accommodationMedia.sortOrder), asc(accommodationMedia.id));
    return rows.map((row) => nameOf(row.url));
}

async function photoId(name: string): Promise<string> {
    const [row] = await getServiceTestDb()
        .select({ id: accommodationMedia.id })
        .from(accommodationMedia)
        .where(eq(accommodationMedia.url, url(name)));
    if (!row) throw new Error(`No photo ${name}`);
    return row.id;
}

const events = () =>
    getServiceTestDb()
        .select({
            changes: domainEvent.changes,
            actorType: domainEvent.actorType,
            actorId: domainEvent.actorId
        })
        .from(domainEvent)
        .where(eq(domainEvent.entityId, ids.accommodationId));

/** Inserts photos `<prefix>0..n` with `sortOrder` in the reverse order of insertion. */
async function seed(unitGroupId: string, count: number, prefix = 'g') {
    await getServiceTestDb()
        .insert(accommodationMedia)
        .values(
            Array.from({ length: count }, (_, position) => count - 1 - position).map((index) => ({
                accommodationId: ids.accommodationId,
                unitGroupId,
                url: url(`${prefix}${index}`),
                moderationState: 'APPROVED' as const,
                sortOrder: index
            }))
        );
}

async function moderate(moderationState: 'PENDING' | 'REJECTED', ...photoNames: string[]) {
    await getServiceTestDb()
        .update(accommodationMedia)
        .set({ moderationState })
        .where(inArray(accommodationMedia.url, photoNames.map(url)));
}

/** The visible photos of the group with the place each one holds. */
async function places(): Promise<(readonly [string, number])[]> {
    const rows = await getServiceTestDb()
        .select()
        .from(accommodationMedia)
        .where(
            and(
                eq(accommodationMedia.unitGroupId, groupId),
                eq(accommodationMedia.state, 'visible')
            )
        )
        .orderBy(asc(accommodationMedia.sortOrder));
    return rows.map((row) => [nameOf(row.url), row.sortOrder]);
}

const names = (from: number, to: number, prefix = 'g') =>
    Array.from({ length: to - from }, (_, index) => `${prefix}${from + index}`);

const archive = (limit: number) =>
    archiveUnitPhotoSurplus({ ownerId: owner.id, readLimit: async () => limit });

const add = (name: string, maxPhotos: number) =>
    photos.add({
        actor: owner,
        accommodationId: ids.accommodationId,
        groupId,
        media: { url: url(name) },
        maxPhotos
    });

async function restore(
    name: string,
    options: { maxUnitPhotos?: number; unitGroupId?: string; actor?: Actor } = {}
) {
    return listings.restoreMedia(
        options.actor ?? owner,
        { accommodationId: ids.accommodationId, mediaId: await photoId(name) },
        undefined,
        {
            maxUnitPhotos: options.maxUnitPhotos ?? 5,
            ...(options.unitGroupId ? { unitGroupId: options.unitGroupId } : {})
        }
    );
}

/** Takes the listing and queues the requests behind it one by one, so they run in that order. */
async function inOrder(requests: readonly (() => Promise<unknown>)[]): Promise<unknown[]> {
    const db = getServiceTestDb();
    const running: Promise<unknown>[] = [];
    await db.transaction(async (tx) => {
        await tx
            .select({ id: accommodations.id })
            .from(accommodations)
            .where(eq(accommodations.id, ids.accommodationId))
            .for('update');
        for (const request of requests) {
            running.push(request());
            await expect
                .poll(
                    async () => {
                        const { rows } = await db.execute(
                            sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                                WHERE datname = current_database() AND wait_event_type = 'Lock'`
                        );
                        return (rows[0] as { n: number }).n;
                    },
                    { timeout: 10_000 }
                )
                .toBe(running.length);
        }
    });
    return Promise.all(running);
}

beforeAll(() => {
    getServiceTestDb();
    photos = new AccommodationUnitGroupMediaService({ logger: createLoggerMock() });
    reads = new AccommodationUnitReadService({ logger: createLoggerMock() });
    listings = new AccommodationService({ logger: createLoggerMock() });
});

beforeEach(async () => {
    const db = getServiceTestDb();
    ids = await seedAccommodation(db);
    const { accommodationId } = ids;
    owner = createActor({
        id: ids.userId,
        permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
    });
    await db
        .update(accommodations)
        .set({ family: 'COMPLEX', unitNoun: 'CABIN' })
        .where(eq(accommodations.id, accommodationId));
    const groups = await db
        .insert(accommodationUnitGroups)
        .values([
            { accommodationId, name: 'Para 4' },
            { accommodationId, name: 'Para 2' }
        ])
        .returning();
    groupId = groups[0]?.id ?? '';
    otherGroupId = groups[1]?.id ?? '';
    await db.insert(accommodationMedia).values([
        { accommodationId, url: url('cover'), isFeatured: true, sortOrder: 0 },
        { accommodationId, url: url('general1'), sortOrder: 1 },
        { accommodationId, url: url('general2'), sortOrder: 2 }
    ]);
});

afterEach(async () => {
    const db = getServiceTestDb();
    await db
        .delete(accommodationMedia)
        .where(eq(accommodationMedia.accommodationId, ids.accommodationId));
    await db.delete(accommodations).where(eq(accommodations.id, ids.accommodationId));
    await db.delete(destinations).where(eq(destinations.id, ids.destinationId));
    await db.delete(users).where(eq(users.id, ids.userId));
});

afterAll(async () => {
    await closeServiceTestPool();
});

const GENERAL = ['cover', 'general1', 'general2'];

describe('archiveUnitPhotoSurplus', () => {
    it('keeps the first 5 of 10 by order and archives the rest, deleting nothing (AC-16.10)', async () => {
        await seed(groupId, 10);

        expect(await archive(5)).toEqual({ archived: 5 });

        expect(await gallery(groupId)).toEqual(names(0, 5));
        expect(await gallery(groupId, 'archived')).toEqual(names(5, 10));
        const rows = await getServiceTestDb()
            .select()
            .from(accommodationMedia)
            .where(eq(accommodationMedia.unitGroupId, groupId));
        expect(rows).toHaveLength(10);
        expect(rows.filter((row) => row.deletedAt || row.remoteDeletionPendingAt)).toEqual([]);
        expect(rows.filter((row) => row.state === 'archived' && !row.archivedAt)).toEqual([]);
        expect(await events()).toEqual([
            { changes: [{ field: 'media' }], actorType: 'job', actorId: null }
        ]);
    });

    it('changes nothing the second time, not even an event', async () => {
        await seed(groupId, 10);
        await archive(5);
        const before = await getServiceTestDb()
            .select()
            .from(accommodationMedia)
            .where(eq(accommodationMedia.accommodationId, ids.accommodationId))
            .orderBy(asc(accommodationMedia.id));

        expect(await archive(5)).toEqual({ archived: 0 });

        expect(
            await getServiceTestDb()
                .select()
                .from(accommodationMedia)
                .where(eq(accommodationMedia.accommodationId, ids.accommodationId))
                .orderBy(asc(accommodationMedia.id))
        ).toEqual(before);
        expect(await events()).toHaveLength(1);
    });

    it('breaks a tie of order by id', async () => {
        const low = '00000000-0000-4000-8000-0000000000a1';
        const high = 'ffffffff-0000-4000-8000-0000000000a1';
        await getServiceTestDb()
            .insert(accommodationMedia)
            .values(
                [high, low].map((id) => ({
                    id,
                    accommodationId: ids.accommodationId,
                    unitGroupId: groupId,
                    url: url(id),
                    sortOrder: 0
                }))
            );

        await archive(1);

        expect(await gallery(groupId)).toEqual([low]);
    });

    it('counts each group apart and never touches the general gallery', async () => {
        await seed(groupId, 4);
        await seed(otherGroupId, 3, 'o');

        expect(await archive(2)).toEqual({ archived: 3 });

        expect(await gallery(groupId)).toEqual(names(0, 2));
        expect(await gallery(otherGroupId)).toEqual(names(0, 2, 'o'));
        expect(await gallery(null)).toEqual(GENERAL);
    });

    it('keeps an approved photo over an earlier rejected one, and the rest where they were', async () => {
        await seed(groupId, 6);
        await moderate('REJECTED', 'g2');

        expect(await archive(5)).toEqual({ archived: 1 });

        expect(await places()).toEqual([
            ['g0', 0],
            ['g1', 1],
            ['g3', 3],
            ['g4', 4],
            ['g5', 5]
        ]);
        expect(await gallery(groupId, 'archived')).toEqual(['g2']);
    });

    it('keeps the only approved one, behind 5 rejected, and a second run changes nothing', async () => {
        await seed(groupId, 6);
        await moderate('REJECTED', ...names(0, 5));

        expect(await archive(5)).toEqual({ archived: 1 });

        expect(await gallery(groupId)).toEqual([...names(0, 4), 'g5']);
        expect(await gallery(groupId, 'archived')).toEqual(['g4']);
        expect(await archive(5)).toEqual({ archived: 0 });
        expect(await gallery(groupId)).toEqual([...names(0, 4), 'g5']);
    });

    it('ranks approved, then pending, then rejected, counting all of them', async () => {
        await seed(groupId, 6);
        await moderate('REJECTED', 'g0', 'g1');
        await moderate('PENDING', 'g2', 'g3');

        await archive(3);

        // g4 and g5 are the approved ones; g2 the first pending.
        expect(await gallery(groupId)).toEqual(['g2', 'g4', 'g5']);
        expect(await gallery(groupId, 'archived')).toEqual(['g0', 'g1', 'g3']);
    });

    it.each([
        ['no cap, a plan without units', 0],
        ['an unlimited cap', UNLIMITED_LIMIT_VALUE]
    ])('archives nothing with %s', async (_label, limit) => {
        await seed(groupId, 6);

        expect(await archive(limit)).toEqual({ archived: 0 });

        expect(await gallery(groupId)).toHaveLength(6);
        expect(await events()).toEqual([]);
    });

    it('leaves a common listing as it was, whatever the cap', async () => {
        await getServiceTestDb()
            .delete(accommodationUnitGroups)
            .where(eq(accommodationUnitGroups.accommodationId, ids.accommodationId));
        await getServiceTestDb()
            .update(accommodations)
            .set({ family: 'SINGLE', unitNoun: null })
            .where(eq(accommodations.id, ids.accommodationId));

        expect(await archive(1)).toEqual({ archived: 0 });
        expect(await gallery(null)).toEqual(GENERAL);
    });
});

describe('a photo of a group, restored', () => {
    it('is refused while the group is full, and comes back last after an upgrade (AC-16.10)', async () => {
        await seed(groupId, 10);
        await seed(otherGroupId, 1, 'o');
        await archive(5);

        const refused = await restore('g7');

        expect(refused.error).toMatchObject({
            code: ServiceErrorCode.LIMIT_REACHED,
            details: { limitKey: 'max_photos_per_unit', currentCount: 5, maxAllowed: 5 }
        });
        expect(await gallery(groupId)).toEqual(names(0, 5));

        const { error } = await restore('g7', { maxUnitPhotos: 10, unitGroupId: groupId });

        expect(error).toBeUndefined();
        expect(await gallery(groupId)).toEqual([...names(0, 5), 'g7']);
        const [row] = await getServiceTestDb()
            .select()
            .from(accommodationMedia)
            .where(eq(accommodationMedia.url, url('g7')));
        expect(row).toMatchObject({ sortOrder: 5, archivedAt: null, state: 'visible' });
    });

    it('does not move or duplicate a visible one', async () => {
        await seed(groupId, 3);

        const { error } = await restore('g0');

        expect(error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(await gallery(groupId)).toEqual(names(0, 3));
    });

    it('is not found through another group or by somebody else', async () => {
        await seed(groupId, 3);
        await archive(2);
        const stranger = createActor({ permissions: owner.permissions });

        const wrongGroup = await restore('g2', { unitGroupId: otherGroupId });
        const generalPhoto = await restore('general1', { unitGroupId: groupId });
        const foreign = await restore('g2', { actor: stranger, unitGroupId: groupId });

        expect(wrongGroup.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(generalPhoto.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(foreign.error).toBeDefined();
        expect(await gallery(groupId, 'archived')).toEqual(['g2']);
    });

    it('fails closed for a caller that gives no cap', async () => {
        await seed(groupId, 2);
        await archive(1);

        const { error } = await listings.restoreMedia(owner, {
            accommodationId: ids.accommodationId,
            mediaId: await photoId('g1')
        });

        expect(error?.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
        expect(await gallery(groupId, 'archived')).toEqual(['g1']);
    });

    it('takes the last place once when two arrive at the same time', async () => {
        await seed(groupId, 3);
        await archive(1);
        const [first, second] = [await photoId('g1'), await photoId('g2')];
        const one = (mediaId: string) => () =>
            listings.restoreMedia(
                owner,
                { accommodationId: ids.accommodationId, mediaId },
                undefined,
                { maxUnitPhotos: 2 }
            );

        await inOrder([one(first), one(second)]);

        expect(await gallery(groupId)).toEqual(['g0', 'g1']);
    });

    it('a photo of the general gallery comes back with any cap, as before', async () => {
        await listings.archiveMedia(owner, {
            accommodationId: ids.accommodationId,
            mediaId: await photoId('general1')
        });

        const { error } = await listings.restoreMedia(owner, {
            accommodationId: ids.accommodationId,
            mediaId: await photoId('general1')
        });

        expect(error).toBeUndefined();
        expect(await gallery(null)).toEqual(['cover', 'general2', 'general1']);
    });
});

describe('an upload while the surplus is archived', () => {
    it.each([
        ['the upload first', ['upload', 'archive']],
        ['the archiving first', ['archive', 'upload']]
    ])('never leaves more visible than the cap: %s', async (_label, order) => {
        await seed(groupId, 4);
        const run: Record<string, () => Promise<unknown>> = {
            // The upload was judged with the cap of the old plan.
            upload: () => add('new', 10),
            archive: () => archive(2)
        };

        await inOrder(order.map((step) => run[step] as () => Promise<unknown>));
        // The notice of the change arrives again, as any coverage notice may.
        const again = await archive(2);

        expect(await gallery(groupId)).toEqual(['g0', 'g1']);
        expect(again.archived).toBe(order[0] === 'upload' ? 0 : 1);
    });

    it('refuses the upload that comes after it under the new cap', async () => {
        await seed(groupId, 4);

        const [, uploaded] = await inOrder([() => archive(2), () => add('new', 2)]);

        expect(uploaded).toMatchObject({ error: { code: ServiceErrorCode.LIMIT_REACHED } });
        expect(await gallery(groupId)).toEqual(['g0', 'g1']);
    });
});

describe('listGroupPhotos', () => {
    it('lists the archived ones only when asked', async () => {
        await seed(groupId, 3);
        await archive(1);
        const input = { actor: owner, accommodationId: ids.accommodationId, groupId };

        const visible = await reads.listGroupPhotos(input);
        const archived = await reads.listGroupPhotos({ ...input, state: 'archived' });

        expect(visible.data?.map((photo) => nameOf(photo.url))).toEqual(['g0']);
        expect(archived.data?.map((photo) => nameOf(photo.url))).toEqual(['g1', 'g2']);
    });
});
