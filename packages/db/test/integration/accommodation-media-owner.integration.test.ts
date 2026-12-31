/**
 * Integration test: a read of photos says whose photos it wants, and a photo of a unit
 * group never answers a read of the listing (HOS-4018, AC-3.4, model part).
 */
import { and, eq, sql } from 'drizzle-orm';
import type { PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import {
    type AccommodationMediaOwner,
    accommodationMediaModel
} from '../../src/models/accommodation/accommodationMedia.model.ts';
import { accommodationCommonAreas, accommodationMedia } from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, getTestDb, getTestPool, withTestTransaction } from './helpers.ts';
import { photoValues } from './support/accommodation-unit-rows.ts';
import {
    expectViolation,
    type SeededOwner,
    seedGroup,
    seedListing,
    seedOwner
} from './support/accommodation-units.ts';

afterAll(async () => closeTestPool());

const GENERAL = ['area', 'cover', 'general'];
const GROUP_A = ['a-1', 'a-2'];
const GROUP_B = ['b-1', 'b-2'];

/** Two general photos (one is the cover), one of an area and two of each of two groups. */
async function seedPhotos({
    db,
    owner
}: {
    readonly db: DrizzleClient;
    readonly owner: SeededOwner;
}) {
    const accommodationId = await seedListing({ db, owner });
    const groupA = await seedGroup({ db, accommodationId });
    const groupB = await seedGroup({ db, accommodationId });
    const [area] = await db
        .insert(accommodationCommonAreas)
        .values({ accommodationId, kind: 'POOL', name: 'Pileta' })
        .returning();
    if (!area) throw new Error('Failed to insert common area');
    const photo = photoValues({ accommodationId });
    await db.insert(accommodationMedia).values([
        { ...photo, publicId: 'cover', isFeatured: true, sortOrder: 0 },
        { ...photo, publicId: 'general', sortOrder: 1 },
        { ...photo, publicId: 'area', commonAreaId: area.id, sortOrder: 2 },
        { ...photo, publicId: 'a-1', unitGroupId: groupA, sortOrder: 0 },
        { ...photo, publicId: 'a-2', unitGroupId: groupA, sortOrder: 1 },
        { ...photo, publicId: 'b-1', unitGroupId: groupB, sortOrder: 0 },
        { ...photo, publicId: 'b-2', unitGroupId: groupB, sortOrder: 1 }
    ]);
    return { accommodationId, groupA, groupB };
}

const names = (rows: readonly { readonly publicId?: string | null }[] | undefined) =>
    (rows ?? []).map(({ publicId }) => publicId).sort();

describe('accommodationMediaModel owner (AC-3.4)', () => {
    it('returns disjoint sets for the listing and each group, that add up to all', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { accommodationId, groupA, groupB } = await seedPhotos({ db: tx, owner });
            const cases: readonly [AccommodationMediaOwner, readonly string[]][] = [
                ['listing', GENERAL],
                [{ unitGroupId: groupA }, GROUP_A],
                [{ unitGroupId: groupB }, GROUP_B],
                ['all', [...GROUP_A, 'area', ...GROUP_B, 'cover', 'general']]
            ];
            for (const [mediaOwner, expected] of cases) {
                const read = { accommodationId, owner: mediaOwner, tx };
                const whole = await accommodationMediaModel.findByAccommodation(read);
                expect(names(whole.items)).toEqual(expected);
                expect(whole.total).toBe(expected.length);

                const page = await accommodationMediaModel.findByAccommodation({
                    ...read,
                    page: 2,
                    pageSize: 1
                });
                expect(page.items).toHaveLength(1);
                expect(expected).toContain(page.items[0]?.publicId);
                expect(page.total).toBe(expected.length);
            }
        });
    });

    it('does not mix listings nor groups in the batch read', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const one = await seedPhotos({ db: tx, owner });
            const two = await seedPhotos({ db: tx, owner });
            const accommodationIds = [one.accommodationId, two.accommodationId];

            const listing = await accommodationMediaModel.findByAccommodations({
                accommodationIds,
                owner: 'listing',
                tx
            });
            for (const id of accommodationIds) {
                const rows = listing.get(id);
                expect(names(rows)).toEqual(GENERAL);
                expect(rows?.every((row) => row.accommodationId === id)).toBe(true);
            }

            const group = await accommodationMediaModel.findByAccommodations({
                accommodationIds,
                owner: { unitGroupId: two.groupB },
                tx
            });
            expect([...group.keys()]).toEqual([two.accommodationId]);
            expect(names(group.get(two.accommodationId))).toEqual(GROUP_B);

            const all = await accommodationMediaModel.findByAccommodations({
                accommodationIds,
                owner: 'all',
                tx
            });
            expect(all.get(one.accommodationId)).toHaveLength(7);
        });
    });

    it('answers the cover of the listing, and null when it has none', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { accommodationId } = await seedPhotos({ db: tx, owner });
            const read = { accommodationId, owner: 'listing', tx } as const;
            expect((await accommodationMediaModel.findFeatured(read))?.publicId).toBe('cover');
            await tx
                .delete(accommodationMedia)
                .where(
                    and(
                        eq(accommodationMedia.accommodationId, accommodationId),
                        eq(accommodationMedia.isFeatured, true)
                    )
                );
            expect(await accommodationMediaModel.findFeatured(read)).toBeNull();
        });
    });
});

/**
 * The unit keys of occupancy, calendars and interactions coexist with the old ones until
 * U14.9, and a write that conflicts on the old one fails with 23505. Photos are not in that
 * case, and these tests keep it that way.
 */
describe('photo writes while the old and the new keys coexist', () => {
    it('have no unique key but the single cover and its proposal, which no unit column is part of', async () => {
        const { rows } = await getTestDb().execute<{ indexdef: string }>(sql`
            SELECT indexdef FROM pg_indexes
            WHERE tablename = 'accommodation_media' AND indexdef LIKE 'CREATE UNIQUE%'
              AND indexname <> 'accommodation_media_pkey'
            ORDER BY indexname`);
        expect(rows).toHaveLength(2);
        expect(rows[0]?.indexdef).toContain('accommodation_media_cover_proposal_idx');
        expect(rows[1]?.indexdef).toContain('uq_accommodation_media_single_featured');
        for (const { indexdef } of rows) expect(indexdef).toMatch(/\(accommodation_id\) WHERE/);
    });

    it('accept simultaneous photos in one position, of the listing and of its groups', async () => {
        const db = getTestDb();
        const owner = await seedOwner({ db });
        const accommodationId = await seedListing({ db, owner });
        const [one, two]: PoolClient[] = await Promise.all([
            getTestPool().connect(),
            getTestPool().connect()
        ]);
        if (!one || !two) throw new Error('Failed to open two connections');
        try {
            const groupA = await seedGroup({ db, accommodationId });
            const groupB = await seedGroup({ db, accommodationId });
            const insert = `INSERT INTO accommodation_media
                (accommodation_id, unit_group_id, url, sort_order) VALUES ($1, $2, 'x', 0)`;
            for (const [first, second] of [
                [null, null],
                [groupA, groupA],
                [groupA, groupB],
                [null, groupA]
            ]) {
                // Both transactions are open at once: a unique key would block the second.
                for (const client of [one, two]) {
                    await client.query('BEGIN');
                    await client.query(`SET LOCAL lock_timeout = '5s'`);
                }
                await one.query(insert, [accommodationId, first]);
                await two.query(insert, [accommodationId, second]);
                await one.query('COMMIT');
                await two.query('COMMIT');
            }
            const { total } = await accommodationMediaModel.findByAccommodation({
                accommodationId,
                owner: 'all',
                tx: db
            });
            expect(total).toBe(8);
        } finally {
            for (const client of [one, two]) {
                await client.query('ROLLBACK');
                client.release();
            }
            await db.execute(sql`DELETE FROM accommodation_media
                WHERE accommodation_id = ${accommodationId}`);
            await db.execute(sql`DELETE FROM accommodations WHERE id = ${accommodationId}`);
            await db.execute(sql`DELETE FROM destinations WHERE id = ${owner.destinationId}`);
            await db.execute(sql`DELETE FROM users WHERE id = ${owner.ownerId}`);
        }
    });

    it('still refuse a second cover, whatever the groups hold', async () => {
        await withTestTransaction(async (tx) => {
            const owner = await seedOwner({ db: tx });
            const { accommodationId } = await seedPhotos({ db: tx, owner });
            await expectViolation({
                tx,
                code: '23505',
                constraint: 'uq_accommodation_media_single_featured',
                run: (sp) =>
                    sp
                        .insert(accommodationMedia)
                        .values({ ...photoValues({ accommodationId }), isFeatured: true })
            });
        });
    });
});
