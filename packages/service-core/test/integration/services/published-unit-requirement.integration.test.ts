/**
 * What a unit group with a published unit cannot lose (HOS-4483, AC-4.11), on a real database: its
 * values and its last visible photo. Also what happens to the file of a photo: never before the
 * check, never under a lock, and never lost track of.
 */
import {
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    destinations,
    eq,
    sql,
    users
} from '@repo/db';
import type { ImageProvider } from '@repo/media/server';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { AccommodationUnitGroupService } from '../../../src/services/accommodation-unit';
import type { Actor } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { atTheSameTime } from './at-the-same-time';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation } from './helpers';

const remove = vi.fn<ImageProvider['delete']>();
const REQUIRED = {
    name: 'Para 4',
    priceMinor: 100_000,
    capacity: 4,
    bedrooms: 1,
    bathrooms: 1
} as const;

let groups: AccommodationUnitGroupService;
let listings: AccommodationService;
let ids: Awaited<ReturnType<typeof seedAccommodation>>;
let owner: Actor;
let groupId: string;

const file = (name: string) => `hospeda/test/hos4483/${name}`;

async function photo(
    name: string,
    values: Partial<typeof accommodationMedia.$inferInsert> = {}
): Promise<string> {
    const [row] = await getServiceTestDb()
        .insert(accommodationMedia)
        .values({
            accommodationId: ids.accommodationId,
            unitGroupId: groupId,
            url: `https://res.cloudinary.com/hospeda/image/upload/v1/${file(name)}.jpg`,
            publicId: file(name),
            moderationState: 'APPROVED',
            sortOrder: 0,
            ...values
        })
        .returning({ id: accommodationMedia.id });
    return row?.id ?? '';
}

const unit = (status: 'DRAFT' | 'PUBLISHED' | 'STORED', deletedAt: Date | null = null) =>
    getServiceTestDb()
        .insert(accommodationUnits)
        .values({
            accommodationId: ids.accommodationId,
            unitGroupId: groupId,
            name: `Unidad ${crypto.randomUUID().slice(0, 8)}`,
            status,
            storedAt: status === 'STORED' ? new Date() : null,
            deletedAt
        });

async function readPhoto(id: string) {
    const [row] = await getServiceTestDb()
        .select()
        .from(accommodationMedia)
        .where(eq(accommodationMedia.id, id));
    if (!row) throw new Error('No photo');
    return row;
}

const removePhoto = (mediaId: string) =>
    listings.removeMedia(owner, { accommodationId: ids.accommodationId, mediaId });

const setGroup = (values: Partial<typeof accommodationUnitGroups.$inferInsert>) =>
    getServiceTestDb()
        .update(accommodationUnitGroups)
        .set(values)
        .where(eq(accommodationUnitGroups.id, groupId));

const patch = (data: Record<string, unknown>) =>
    groups.patch({
        actor: owner,
        accommodationId: ids.accommodationId,
        groupId,
        data: { version: 1, ...data } as never
    });

const requirement = (...missing: string[]) => ({
    code: ServiceErrorCode.PUBLISHED_UNIT_REQUIREMENT,
    reason: ServiceErrorCode.PUBLISHED_UNIT_REQUIREMENT,
    details: { missing }
});

beforeAll(() => {
    getServiceTestDb();
    groups = new AccommodationUnitGroupService({ logger: createLoggerMock() });
    listings = new AccommodationService({ logger: createLoggerMock() }, undefined, {
        delete: remove
    } as unknown as ImageProvider);
});

beforeEach(async () => {
    remove.mockReset().mockResolvedValue({ wasPresent: true });
    const db = getServiceTestDb();
    ids = await seedAccommodation(db);
    owner = createActor({
        id: ids.userId,
        permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
    });
    // The listing stays a draft: what counts is the unit.
    await db
        .update(accommodations)
        .set({ family: 'COMPLEX', unitNoun: 'CABIN', publicationStatus: 'DRAFT' })
        .where(eq(accommodations.id, ids.accommodationId));
    const [group] = await db
        .insert(accommodationUnitGroups)
        .values({ accommodationId: ids.accommodationId, ...REQUIRED })
        .returning();
    groupId = group?.id ?? '';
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

describe('the values of the group', () => {
    it.each([
        'price',
        'capacity',
        'bedrooms',
        'bathrooms'
    ])('a published unit keeps its %s, and nothing of the request is saved', async (field) => {
        await unit('PUBLISHED');

        const { error } = await patch({ [field]: null, description: 'Nueva' });

        expect(error).toMatchObject(requirement(field));
        const [saved] = await getServiceTestDb()
            .select()
            .from(accommodationUnitGroups)
            .where(eq(accommodationUnitGroups.id, groupId));
        expect(saved).toMatchObject({ ...REQUIRED, description: null, version: 1 });
    });

    it('names everything that would be lost, and lets a value change', async () => {
        await unit('PUBLISHED');

        expect((await patch({ price: null, bathrooms: null })).error).toMatchObject(
            requirement('price', 'bathrooms')
        );
        expect((await patch({ capacity: 2, price: 50 })).error).toBeUndefined();
    });

    it('only the live published units hold it', async () => {
        await unit('DRAFT');
        await unit('STORED');
        await unit('PUBLISHED', new Date());

        expect((await patch({ price: null, capacity: null })).error).toBeUndefined();
    });

    it('a group that was already incomplete can be edited, and loses nothing else', async () => {
        await unit('PUBLISHED');
        await setGroup({ priceMinor: null });

        expect((await patch({ price: null, bedrooms: null })).error).toMatchObject(
            requirement('bedrooms')
        );
        expect((await patch({ price: null, description: 'Nueva' })).error).toBeUndefined();
    });
});

describe('the photos of the group', () => {
    it('the last visible one stays, and the storage is never called', async () => {
        await unit('PUBLISHED');
        const last = await photo('last');
        // None of these can be shown.
        await photo('archived', { state: 'archived', archivedAt: new Date() });
        await photo('deleted', { deletedAt: new Date() });
        await photo('leaving', { remoteDeletionPendingAt: new Date() });
        await photo('general', { unitGroupId: null });

        const { error } = await removePhoto(last);

        expect(error).toMatchObject(requirement('photo'));
        expect(remove).not.toHaveBeenCalled();
        expect(await readPhoto(last)).toMatchObject({
            deletedAt: null,
            remoteDeletionPendingAt: null
        });
    });

    it('one that is not the last goes, and so does an archived one', async () => {
        await unit('PUBLISHED');
        await photo('stays');
        const archived = await photo('archived', { state: 'archived', archivedAt: new Date() });
        const other = await photo('other');

        expect((await removePhoto(other)).error).toBeUndefined();
        expect((await removePhoto(archived)).error).toBeUndefined();
        expect(remove.mock.calls.map(([input]) => input.publicId)).toEqual([
            file('other'),
            file('archived')
        ]);
    });

    it('a group without a published unit may lose its last one', async () => {
        await unit('DRAFT');
        await unit('STORED');

        expect((await removePhoto(await photo('last'))).error).toBeUndefined();
        expect(remove).toHaveBeenCalledOnce();
    });

    it('an archived one goes even when nothing can be shown any more', async () => {
        await unit('PUBLISHED');
        const id = await photo('archived', { state: 'archived', archivedAt: new Date() });

        expect((await removePhoto(id)).error).toBeUndefined();
    });

    it('takes nothing before the listing, so it cannot block an edit of the group', async () => {
        const id = await photo('a');
        const db = getServiceTestDb();
        let running: ReturnType<typeof removePhoto> | undefined;
        await db.transaction(async (tx) => {
            const lock = (
                table: typeof accommodations | typeof accommodationUnitGroups,
                row: string
            ) => tx.select({ id: table.id }).from(table).where(eq(table.id, row));
            await lock(accommodations, ids.accommodationId).for('update');
            running = removePhoto(id);
            await expect
                .poll(async () => {
                    const { rows } = await db.execute(
                        sql`SELECT count(*)::int AS n FROM pg_stat_activity
                            WHERE datname = current_database() AND wait_event_type = 'Lock'`
                    );
                    return (rows[0] as { n: number }).n;
                })
                .toBe(1);
            // Both fail at once if the removal already has them.
            await lock(accommodationUnitGroups, groupId).for('update', { noWait: true });
            await tx.execute(
                sql`SELECT 1 FROM ${accommodationMedia} WHERE id = ${id} FOR UPDATE NOWAIT`
            );
        });
        expect((await running)?.error).toBeUndefined();
    });

    it('of two simultaneous removals of the last two, one remains', async () => {
        await unit('PUBLISHED');
        const both = [await photo('a'), await photo('b')];

        const results = await atTheSameTime(
            ids.accommodationId,
            both.map((id) => () => removePhoto(id))
        );

        expect(results.filter(({ error }) => !error)).toHaveLength(1);
        expect(results.find(({ error }) => error)?.error).toMatchObject(requirement('photo'));
        const left = await Promise.all(both.map(readPhoto));
        expect(left.filter(({ deletedAt }) => deletedAt === null)).toHaveLength(1);
        expect(remove).toHaveBeenCalledOnce();
    });

    it('two simultaneous removals of the same one: the second finds nothing', async () => {
        const id = await photo('a');

        const results = await atTheSameTime(ids.accommodationId, [
            () => removePhoto(id),
            () => removePhoto(id)
        ]);

        expect(results.map(({ error }) => error?.code).sort()).toEqual([
            ServiceErrorCode.NOT_FOUND,
            undefined
        ]);
        expect(remove).toHaveBeenCalledOnce();
    });
});

describe('the file of the photo', () => {
    it('is deleted once the row is committed, without any lock, and the mark is cleared', async () => {
        await unit('PUBLISHED');
        await photo('stays');
        const id = await photo('goes');
        let seen: Awaited<ReturnType<typeof readPhoto>> | undefined;
        remove.mockImplementation(async () => {
            seen = await readPhoto(id);
            // Fails at once if somebody still holds them.
            await getServiceTestDb().execute(
                sql`SELECT 1 FROM ${accommodations} a, ${accommodationUnitGroups} g
                    WHERE a.id = ${ids.accommodationId} AND g.id = ${groupId} FOR UPDATE NOWAIT`
            );
            return { wasPresent: true };
        });

        expect((await removePhoto(id)).error).toBeUndefined();

        expect(seen?.deletedAt).toBeInstanceOf(Date);
        expect(seen?.remoteDeletionPendingAt).toBeInstanceOf(Date);
        const saved = await readPhoto(id);
        expect(saved.deletedAt).toBeInstanceOf(Date);
        expect(saved.remoteDeletionPendingAt).toBeNull();
    });

    it('stays marked for the daily retry when the storage fails, with its id', async () => {
        remove.mockRejectedValue(new Error('Cloudinary is down'));
        // An old row has its id only inside the URL, and the retry reads the column.
        const id = await photo('old', { publicId: null });

        const { error } = await removePhoto(id);

        expect(error).toBeUndefined();
        const saved = await readPhoto(id);
        expect(saved.deletedAt).toBeInstanceOf(Date);
        expect(saved.remoteDeletionPendingAt).toBeInstanceOf(Date);
        expect(saved.publicId).toBe(file('old'));
    });

    it('is kept while another photo shows it, and deleted with the last one', async () => {
        const shared = { publicId: file('shared'), url: `https://example.com/${file('shared')}` };
        const first = await photo('first', shared);
        const second = await photo('second', { ...shared, unitGroupId: null });

        expect((await removePhoto(first)).error).toBeUndefined();

        // The row goes, and nothing is left for the daily run: the file is not its own any more.
        expect(await readPhoto(first)).toMatchObject({
            deletedAt: expect.any(Date),
            remoteDeletionPendingAt: null
        });
        expect(remove).not.toHaveBeenCalled();

        expect((await removePhoto(second)).error).toBeUndefined();
        expect(remove).toHaveBeenCalledExactlyOnceWith({ publicId: file('shared') });
    });

    it('a photo with no file of ours is not marked: nobody could retry it', async () => {
        const id = await photo('foreign', {
            publicId: null,
            url: 'https://images.example.com/foreign.jpg'
        });

        expect((await removePhoto(id)).error).toBeUndefined();
        expect((await readPhoto(id)).remoteDeletionPendingAt).toBeNull();
        expect(remove).not.toHaveBeenCalled();
    });

    it('a general photo keeps going file first: a storage failure leaves the row', async () => {
        remove.mockRejectedValue(new Error('Cloudinary is down'));
        const id = await photo('general', { unitGroupId: null });

        const { error } = await removePhoto(id);

        expect(error).toBeDefined();
        expect(await readPhoto(id)).toMatchObject({
            deletedAt: null,
            remoteDeletionPendingAt: null
        });
    });
});
