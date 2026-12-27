/**
 * Integration test: the hosted-video models of venue and experience listings (HOS-3066).
 *
 * The one-video-per-listing rule must hold in the DATABASE for each vertical's own table, the
 * same as `accommodation_video_asset` (HOS-2033), and a listing purge must hide and queue the
 * video for provider removal. Needs a real Postgres.
 *
 * Coverage, for venue AND experience:
 *   1. Two concurrent reservations on the same listing: exactly one gets the row.
 *   2. Only a READY and APPROVED live asset is a public candidate; a delete frees the slot.
 *   3. A purge hides the live video and queues it for provider removal.
 *   4. A review decision: pending queue → approve → public; scoped to the listing; reject hides.
 */
import type { Experience, Venue } from '@repo/schemas';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { ExperienceModel } from '../../src/models/experience/experience.model.ts';
import { listingPurgeModel } from '../../src/models/listing/listing-purge.model.ts';
import {
    experienceVideoAssetModel,
    type ListingVideoAssetModel,
    venueVideoAssetModel
} from '../../src/models/listing/listing-video-asset.model.ts';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, getTestDb, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

type Vertical = 'venue' | 'experience';

const CASES: ReadonlyArray<{
    readonly vertical: Vertical;
    readonly model: ListingVideoAssetModel;
    readonly table: string;
    readonly listingTable: string;
}> = [
    {
        vertical: 'venue',
        model: venueVideoAssetModel,
        table: 'venue_video_asset',
        listingTable: 'venues'
    },
    {
        vertical: 'experience',
        model: experienceVideoAssetModel,
        table: 'experience_video_asset',
        listingTable: 'experiences'
    }
];

/** Inserts an owner, a destination and one listing of the vertical. */
async function seedListing(tx: DrizzleClient, vertical: Vertical) {
    const [owner] = await tx.insert(users).values(testData.user()).returning();
    if (!owner) throw new Error('Failed to insert owner');
    const [destination] = await tx
        .insert(destinations)
        .values(testData.destination({ ownerId: owner.id }))
        .returning();
    if (!destination) throw new Error('Failed to insert destination');
    const base = {
        name: `HOS-3066 ${crypto.randomUUID()}`,
        slug: `hos-3066-${crypto.randomUUID()}`,
        summary: 'HOS-3066 video asset test',
        description: 'Listing inserted for the HOS-3066 video asset model test.',
        ownerId: owner.id,
        destinationId: destination.id
    };
    const listing =
        vertical === 'venue'
            ? await new VenueModel().create(
                  { ...base, type: 'RESTAURANT', businessLines: ['food'] } as Partial<Venue>,
                  tx
              )
            : await new ExperienceModel().create(
                  { ...base, type: 'EXCURSION' } as Partial<Experience>,
                  tx
              );
    return { owner, destination, listing };
}

async function countRows(db: DrizzleClient, table: string, listingId: string): Promise<number> {
    const fk = table === 'venue_video_asset' ? 'venue_id' : 'experience_id';
    const result = await db.execute(
        sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)} WHERE ${sql.identifier(fk)} = ${listingId}`
    );
    return Number(result.rows[0]?.n ?? 0);
}

describe.each(CASES)('$vertical hosted video model (HOS-3066)', ({
    vertical,
    model,
    table,
    listingTable
}) => {
    it('paginates oldest first and breaks timestamp ties by asset ID', async () => {
        await withTestTransaction(async (tx) => {
            const assetId = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
            // Deliberately disagree with both insertion order and plain ID order.
            for (const n of [5, 1, 4, 3, 2, 7, 6]) {
                const { listing } = await seedListing(tx, vertical);
                const asset = await model.reserveSlot({
                    listingId: listing.id,
                    providerPublicId: `test/${listing.id}`,
                    tx
                });
                if (!asset) throw new Error('Failed to reserve video');
                await model.markReady({
                    id: asset.id,
                    bytes: 10,
                    durationMs: 100,
                    width: 1280,
                    height: 720,
                    tx
                });
                await tx.execute(sql`UPDATE ${sql.identifier(table)} SET id = ${assetId(n)},
                    created_at = ${n === 7 ? '2024-01-01' : '2024-01-02'}::timestamp WHERE id = ${asset.id}`);
            }
            const ids: string[] = [];
            for (const offset of [0, 2, 4, 6]) {
                const { rows, total } = await model.listPendingReview({ limit: 2, offset, tx });
                expect(total).toBe(7);
                ids.push(...rows.map(({ asset }) => asset.id));
            }
            expect(ids).toEqual([7, 1, 2, 3, 4, 5, 6].map(assetId));
        });
    });

    it('lets exactly one of two CONCURRENT reservations take the live slot', async () => {
        const db = getTestDb();
        const { owner, destination, listing } = await seedListing(db, vertical);
        try {
            const reserve = (token: string) =>
                db.transaction(async (tx) =>
                    model.reserveSlot({
                        listingId: listing.id,
                        providerPublicId: `hospeda/test/${listing.id}/video/${token}`,
                        tx: tx as unknown as DrizzleClient
                    })
                );

            const [a, b] = await Promise.all([reserve('a'), reserve('b')]);

            expect([a, b].filter((row) => row !== null)).toHaveLength(1);
            expect(await countRows(db, table, listing.id)).toBe(1);
        } finally {
            await db.execute(
                sql`DELETE FROM ${sql.identifier(table)} WHERE provider_public_id LIKE ${`hospeda/test/${listing.id}/%`}`
            );
            await db.execute(
                sql`DELETE FROM ${sql.identifier(listingTable)} WHERE id = ${listing.id}`
            );
            await db.delete(destinations).where(eq(destinations.id, destination.id));
            await db.delete(users).where(eq(users.id, owner.id));
        }
    });

    it('exposes only a READY and APPROVED live asset and frees the slot on delete', async () => {
        await withTestTransaction(async (tx) => {
            const { listing } = await seedListing(tx, vertical);
            const reserved = await model.reserveSlot({
                listingId: listing.id,
                providerPublicId: `hospeda/test/${listing.id}/video/one`,
                tx
            });
            if (!reserved) throw new Error('setup');
            const candidate = () => model.findPublicCandidate({ listingId: listing.id, tx });

            expect(await candidate()).toBeNull();
            await model.markReady({
                id: reserved.id,
                bytes: 10,
                durationMs: 30_000,
                width: 1280,
                height: 720,
                tx
            });
            // READY but still PENDING review: not public.
            expect(await candidate()).toBeNull();
            const page = await model.listPendingReview({ limit: 1, offset: 0, tx });
            expect(page).toMatchObject({
                total: 1,
                rows: [
                    { asset: { id: reserved.id }, listing: { id: listing.id, name: listing.name } }
                ]
            });
            expect(await model.listPendingReview({ limit: 1, offset: 1, tx })).toEqual({
                total: 1,
                rows: []
            });
            await tx.execute(
                sql`UPDATE ${sql.identifier(table)} SET moderation_state = 'APPROVED' WHERE id = ${reserved.id}`
            );
            expect((await candidate())?.id).toBe(reserved.id);

            await model.softDeleteAndQueueCleanup({
                id: reserved.id,
                listingId: listing.id,
                tx
            });
            expect(await candidate()).toBeNull();
            const next = await model.reserveSlot({
                listingId: listing.id,
                providerPublicId: `hospeda/test/${listing.id}/video/two`,
                tx
            });
            expect(next).not.toBeNull();
        });
    });

    it('a review approves into public, is scoped to the listing, and a rejection hides it', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, listing } = await seedListing(tx, vertical);
            const reserved = await model.reserveSlot({
                listingId: listing.id,
                providerPublicId: `hospeda/test/${listing.id}/video/review`,
                tx
            });
            if (!reserved) throw new Error('setup');
            await model.markReady({
                id: reserved.id,
                bytes: 10,
                durationMs: 30_000,
                width: 1280,
                height: 720,
                tx
            });
            const candidate = () => model.findPublicCandidate({ listingId: listing.id, tx });
            const decide = (input: {
                listingId: string;
                decision: 'APPROVED' | 'REJECTED';
                expectedState?: 'PENDING' | 'APPROVED';
            }) =>
                model.recordModeration({
                    id: reserved.id,
                    listingId: input.listingId,
                    decision: input.decision,
                    reviewerId: owner.id,
                    rejectionReason: input.decision === 'REJECTED' ? 'Not the listing' : null,
                    expectedState: input.expectedState,
                    tx
                });

            expect(await candidate()).toBeNull();
            expect(
                await decide({
                    listingId: crypto.randomUUID(),
                    decision: 'APPROVED',
                    expectedState: 'PENDING'
                })
            ).toEqual({ kind: 'missing' });
            expect(await candidate()).toBeNull();

            const approved = await decide({
                listingId: listing.id,
                decision: 'APPROVED',
                expectedState: 'PENDING'
            });
            expect(approved).toMatchObject({
                kind: 'updated',
                row: { moderationState: 'APPROVED', reviewedById: owner.id }
            });
            expect((await candidate())?.id).toBe(reserved.id);

            // Somebody else decided over PENDING too, and over the state it already has.
            const conflict = { kind: 'conflict', currentState: 'APPROVED' };
            for (const late of [
                { decision: 'REJECTED', expectedState: 'PENDING' },
                { decision: 'APPROVED', expectedState: 'PENDING' },
                { decision: 'APPROVED', expectedState: 'APPROVED' }
            ] as const) {
                expect(await decide({ listingId: listing.id, ...late })).toEqual(conflict);
            }
            expect((await candidate())?.id).toBe(reserved.id);

            // Without the expected state the last decision applies, as before.
            const rejected = await decide({ listingId: listing.id, decision: 'REJECTED' });
            expect(rejected).toMatchObject({
                kind: 'updated',
                row: { rejectionReason: 'Not the listing' }
            });
            expect(await candidate()).toBeNull();
        });
    });

    it('a purge hides the live video and queues its provider removal', async () => {
        await withTestTransaction(async (tx) => {
            const { listing } = await seedListing(tx, vertical);
            const reserved = await model.reserveSlot({
                listingId: listing.id,
                providerPublicId: `hospeda/test/${listing.id}/video/purge`,
                tx
            });
            if (!reserved) throw new Error('setup');
            const at = new Date('2026-12-15T12:00:00Z');

            await listingPurgeModel.purgeListingContent({
                tx,
                vertical,
                listingId: listing.id,
                at
            });

            const result = await tx.execute(
                sql`SELECT deleted_at, provider_deletion_pending_at FROM ${sql.identifier(table)} WHERE id = ${reserved.id}`
            );
            const row = result.rows[0] as
                | { deleted_at: Date | null; provider_deletion_pending_at: Date | null }
                | undefined;
            expect(row?.deleted_at).not.toBeNull();
            expect(row?.provider_deletion_pending_at).not.toBeNull();
        });
    });
});
