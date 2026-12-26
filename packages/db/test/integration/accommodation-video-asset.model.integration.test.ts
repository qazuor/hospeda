/**
 * Integration test: AccommodationVideoAssetModel (HOS-2033).
 *
 * The one-video-per-listing rule must hold in the DATABASE, not in a fake: the live-slot
 * partial unique index plus `ON CONFLICT DO NOTHING` is what makes two concurrent uploads
 * unable to both obtain the slot. Needs a real Postgres, so CI runs it; it is not run locally.
 *
 * Coverage:
 *   1. Two concurrent reservations on the same accommodation: exactly one gets the row.
 *   2. A deleted video frees the slot, and a deleted row is never resurrected by a decision.
 *   3. A moderation decision on a deleted asset is a no-op (delete wins the race).
 *   4. `findPublicCandidate` returns only a READY and APPROVED live asset.
 */
import { PublicationStatusEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { accommodationVideoAssetModel } from '../../src/models/accommodation/accommodationVideoAsset.model.ts';
import { accommodationVideoAssets } from '../../src/schemas/accommodation/accommodation_video_asset.dbschema.ts';
import { accommodations, destinations, users } from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, getTestDb, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => {
    await closeTestPool();
});

/** Inserts an owner, a destination and an accommodation, and returns their ids. */
async function seedAccommodation(tx: DrizzleClient) {
    const [owner] = await tx.insert(users).values(testData.user()).returning();
    if (!owner) throw new Error('Failed to insert owner');
    const [destination] = await tx
        .insert(destinations)
        .values(testData.destination({ ownerId: owner.id }))
        .returning();
    if (!destination) throw new Error('Failed to insert destination');
    const [accommodation] = await tx
        .insert(accommodations)
        .values({
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            inactiveSince: new Date(),
            deadlinesVersion: 1,
            ownerId: owner.id,
            destinationId: destination.id,
            slug: `hos2033-video-${crypto.randomUUID().slice(0, 8)}`,
            name: 'HOS-2033 video asset test',
            summary: 'Regression test for the AccommodationVideoAssetModel.',
            type: 'HOUSE',
            description: 'Accommodation inserted for the HOS-2033 video asset model test.'
        })
        .returning();
    if (!accommodation) throw new Error('Failed to insert accommodation');
    return { owner, destination, accommodation };
}

describe('AccommodationVideoAssetModel (HOS-2033)', () => {
    it('paginates oldest first and breaks timestamp ties by asset ID', async () => {
        await withTestTransaction(async (tx) => {
            const model = accommodationVideoAssetModel;
            const assetId = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
            for (const n of [5, 1, 4, 3, 2, 7, 6]) {
                const { accommodation } = await seedAccommodation(tx);
                const asset = await model.reserveSlot({
                    accommodationId: accommodation.id,
                    providerPublicId: `test/${accommodation.id}`,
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
                await tx
                    .update(accommodationVideoAssets)
                    .set({
                        id: assetId(n),
                        createdAt: new Date(n === 7 ? '2024-01-01' : '2024-01-02')
                    })
                    .where(eq(accommodationVideoAssets.id, asset.id));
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
        // Committed fixtures: the two reservations need two real connections, which a
        // single rolled-back transaction cannot give.
        const db = getTestDb();
        const { owner, destination, accommodation } = await seedAccommodation(db);
        try {
            const reserve = (token: string) =>
                db.transaction(async (tx) =>
                    accommodationVideoAssetModel.reserveSlot({
                        accommodationId: accommodation.id,
                        providerPublicId: `hospeda/test/${accommodation.id}/video/${token}`,
                        tx: tx as unknown as DrizzleClient
                    })
                );

            const [a, b] = await Promise.all([reserve('a'), reserve('b')]);

            expect([a, b].filter((row) => row !== null)).toHaveLength(1);
            const live = await db
                .select()
                .from(accommodationVideoAssets)
                .where(eq(accommodationVideoAssets.accommodationId, accommodation.id));
            expect(live).toHaveLength(1);
        } finally {
            await db
                .delete(accommodationVideoAssets)
                .where(eq(accommodationVideoAssets.accommodationId, accommodation.id));
            await db.delete(accommodations).where(eq(accommodations.id, accommodation.id));
            await db.delete(destinations).where(eq(destinations.id, destination.id));
            await db.delete(users).where(eq(users.id, owner.id));
        }
    });

    it('exposes only a READY and APPROVED live asset, frees the slot on delete and never resurrects it', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, accommodation } = await seedAccommodation(tx);
            const reserved = await accommodationVideoAssetModel.reserveSlot({
                accommodationId: accommodation.id,
                providerPublicId: `hospeda/test/${accommodation.id}/video/one`,
                tx
            });
            expect(reserved).not.toBeNull();
            if (!reserved) return;
            const candidate = () =>
                accommodationVideoAssetModel.findPublicCandidate({
                    accommodationId: accommodation.id,
                    tx
                });

            // RESERVED and PENDING: not public.
            expect(await candidate()).toBeNull();
            await accommodationVideoAssetModel.markReady({
                id: reserved.id,
                bytes: 10,
                durationMs: 30_000,
                width: 1280,
                height: 720,
                tx
            });
            // READY but still PENDING review: not public.
            expect(await candidate()).toBeNull();
            const page = await accommodationVideoAssetModel.listPendingReview({
                limit: 1,
                offset: 0,
                tx
            });
            expect(page).toMatchObject({
                total: 1,
                rows: [
                    {
                        asset: { id: reserved.id },
                        listing: { id: accommodation.id, name: accommodation.name },
                        owner: { id: owner.id }
                    }
                ]
            });
            expect(
                await accommodationVideoAssetModel.listPendingReview({ limit: 1, offset: 1, tx })
            ).toEqual({ total: 1, rows: [] });

            await accommodationVideoAssetModel.recordModeration({
                id: reserved.id,
                accommodationId: accommodation.id,
                decision: 'REJECTED',
                reviewerId: owner.id,
                rejectionReason: 'no',
                tx
            });
            expect(await candidate()).toBeNull();

            const approve = (expectedState: 'PENDING' | 'REJECTED') =>
                accommodationVideoAssetModel.recordModeration({
                    id: reserved.id,
                    accommodationId: accommodation.id,
                    decision: 'APPROVED',
                    reviewerId: owner.id,
                    rejectionReason: null,
                    expectedState,
                    tx
                });
            expect(await approve('PENDING')).toEqual({
                kind: 'conflict',
                currentState: 'REJECTED'
            });
            expect(await candidate()).toBeNull();
            expect(await approve('REJECTED')).toMatchObject({
                kind: 'updated',
                row: { moderationState: 'APPROVED', rejectionReason: null }
            });
            expect((await candidate())?.id).toBe(reserved.id);

            // The owner deletes: hidden at once, slot free, and a later decision is a no-op.
            await accommodationVideoAssetModel.softDeleteAndQueueCleanup({
                id: reserved.id,
                accommodationId: accommodation.id,
                tx
            });
            expect(await candidate()).toBeNull();
            expect(
                await accommodationVideoAssetModel.recordModeration({
                    id: reserved.id,
                    accommodationId: accommodation.id,
                    decision: 'APPROVED',
                    reviewerId: owner.id,
                    rejectionReason: null,
                    expectedState: 'APPROVED',
                    tx
                })
            ).toEqual({ kind: 'missing' });
            const next = await accommodationVideoAssetModel.reserveSlot({
                accommodationId: accommodation.id,
                providerPublicId: `hospeda/test/${accommodation.id}/video/two`,
                tx
            });
            expect(next).not.toBeNull();
        });
    });

    it('claims a stale reservation only while it is still RESERVED (compare-and-set)', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodation } = await seedAccommodation(tx);
            const reserved = await accommodationVideoAssetModel.reserveSlot({
                accommodationId: accommodation.id,
                providerPublicId: `hospeda/test/${accommodation.id}/video/cas`,
                tx
            });
            if (!reserved) throw new Error('setup');
            const staleBefore = new Date(Date.now() + 60_000);

            // The upload completes first: the stale sweep must neither claim nor hide it.
            await accommodationVideoAssetModel.markReady({
                id: reserved.id,
                bytes: 10,
                durationMs: 30_000,
                width: 1280,
                height: 720,
                tx
            });
            const claimedAfterReady = await accommodationVideoAssetModel.queueStaleReservations({
                ids: [reserved.id],
                staleBefore,
                tx
            });
            expect(claimedAfterReady).toEqual([]);
            const [row] = await tx
                .select()
                .from(accommodationVideoAssets)
                .where(eq(accommodationVideoAssets.id, reserved.id));
            expect(row).toMatchObject({ processingState: 'READY', deletedAt: null });
            expect(row?.uploadEndedAt).not.toBeNull();
        });
    });

    it('claims a genuinely abandoned reservation, once, and leaves its end marker empty', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodation } = await seedAccommodation(tx);
            const reserved = await accommodationVideoAssetModel.reserveSlot({
                accommodationId: accommodation.id,
                providerPublicId: `hospeda/test/${accommodation.id}/video/abandoned`,
                tx
            });
            if (!reserved) throw new Error('setup');
            const input = {
                ids: [reserved.id],
                staleBefore: new Date(Date.now() + 60_000),
                tx
            };

            expect(await accommodationVideoAssetModel.queueStaleReservations(input)).toEqual([
                reserved.id
            ]);
            expect(await accommodationVideoAssetModel.queueStaleReservations(input)).toEqual([]);
            const [row] = await tx
                .select()
                .from(accommodationVideoAssets)
                .where(eq(accommodationVideoAssets.id, reserved.id));
            expect(row?.uploadEndedAt).toBeNull();
            expect(row?.providerDeletionPendingAt).not.toBeNull();
        });
    });

    it('does not overwrite a READY row when the failure update arrives late (compare-and-set)', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodation } = await seedAccommodation(tx);
            const reserved = await accommodationVideoAssetModel.reserveSlot({
                accommodationId: accommodation.id,
                providerPublicId: `hospeda/test/${accommodation.id}/video/late-failure`,
                tx
            });
            if (!reserved) throw new Error('setup');
            await accommodationVideoAssetModel.markReady({
                id: reserved.id,
                bytes: 10,
                durationMs: 30_000,
                width: 1280,
                height: 720,
                tx
            });

            const claimed = await accommodationVideoAssetModel.markFailedAndQueueCleanup({
                id: reserved.id,
                tx
            });

            expect(claimed).toBeNull();
            const [row] = await tx
                .select()
                .from(accommodationVideoAssets)
                .where(eq(accommodationVideoAssets.id, reserved.id));
            expect(row).toMatchObject({
                processingState: 'READY',
                deletedAt: null,
                providerDeletionPendingAt: null
            });
        });
    });

    it('claims a RESERVED row on failure and returns it', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodation } = await seedAccommodation(tx);
            const reserved = await accommodationVideoAssetModel.reserveSlot({
                accommodationId: accommodation.id,
                providerPublicId: `hospeda/test/${accommodation.id}/video/failure`,
                tx
            });
            if (!reserved) throw new Error('setup');

            const claimed = await accommodationVideoAssetModel.markFailedAndQueueCleanup({
                id: reserved.id,
                tx
            });

            expect(claimed?.id).toBe(reserved.id);
            expect(claimed?.providerDeletionPendingAt).not.toBeNull();
            expect(claimed?.uploadEndedAt).not.toBeNull();
        });
    });
});
