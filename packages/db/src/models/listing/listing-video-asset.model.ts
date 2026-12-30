import { and, asc, count, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { experienceVideoAssets } from '../../schemas/experience/experience_video_asset.dbschema.ts';
import { experiences } from '../../schemas/experience/experiences.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import { venues } from '../../schemas/venue/venue.dbschema.ts';
import {
    type SelectVenueVideoAsset,
    venueVideoAssets
} from '../../schemas/venue/venue_video_asset.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import type {
    VideoModerationDecision,
    VideoModerationOutcome
} from '../accommodation/accommodationVideoAsset.model.ts';

/**
 * Row of an own-MP4 asset of a venue or an experience (HOS-3066). Both tables share their
 * columns (`listingVideoAssetColumns`), so their rows have the same shape.
 */
export type ListingVideoAssetRow = SelectVenueVideoAsset;

/**
 * The asset table of one vertical. Typed as the venue table: both tables are built from the
 * same column and index builders, so their columns have the same TypeScript names and SQL
 * types and differ only in the table and foreign key column NAMES, which Drizzle reads from
 * the table object at run time.
 */
type ListingVideoAssetTable = typeof venueVideoAssets;

/**
 * Persistence of the hosted video of a venue or experience listing (HOS-3066), the same
 * operations `accommodationVideoAssetModel` runs on `accommodation_video_asset` (HOS-2033).
 *
 * Every finder that feeds a read excludes soft-deleted rows. The slot reservation relies on
 * the partial unique index `uq_<table>_live_slot`, so two concurrent uploads cannot both
 * obtain the slot: the loser's insert is a no-op and `reserveSlot` returns `null`.
 *
 * @param videoAssetTable - The vertical's asset table.
 * @returns The model bound to that table.
 */
function createListingVideoAssetModel(
    videoAssetTable: ListingVideoAssetTable,
    listingTable: typeof venues | typeof experiences
) {
    function pendingVideos({ db }: { readonly db: DrizzleClient }) {
        return db
            .select({
                asset: videoAssetTable,
                listing: { id: listingTable.id, name: listingTable.name, slug: listingTable.slug },
                owner: { id: users.id, displayName: users.displayName }
            })
            .from(videoAssetTable)
            .innerJoin(listingTable, eq(listingTable.id, videoAssetTable.listingId))
            .innerJoin(users, eq(users.id, listingTable.ownerId))
            .where(
                and(
                    eq(videoAssetTable.moderationState, 'PENDING'),
                    eq(videoAssetTable.processingState, 'READY'),
                    isNull(videoAssetTable.deletedAt)
                )
            );
    }

    async function readPendingReviewStats({ tx }: { readonly tx?: DrizzleClient }) {
        const db = tx ?? getDb();
        const pending = pendingVideos({ db }).as('pending_videos');
        const [row] = await db
            .select({
                count: count(),
                oldestAt: sql<Date | null>`min(${pending.asset.createdAt})`.mapWith(
                    videoAssetTable.createdAt
                )
            })
            .from(pending);
        return { count: row?.count ?? 0, oldestAt: row?.oldestAt ?? null };
    }

    return {
        /** Counts the records shown in this listing vertical's video review queue. */
        readPendingReviewStats,
        /**
         * Atomically reserves the single live slot of a listing, BEFORE any provider call.
         *
         * @returns The reserved row, or `null` when the slot is already taken.
         */
        async reserveSlot(input: {
            readonly listingId: string;
            readonly providerPublicId: string;
            readonly tx?: DrizzleClient;
        }): Promise<ListingVideoAssetRow | null> {
            const rows = await (input.tx ?? getDb())
                .insert(videoAssetTable)
                .values({ listingId: input.listingId, providerPublicId: input.providerPublicId })
                .onConflictDoNothing({
                    target: videoAssetTable.listingId,
                    where: sql`deleted_at IS NULL`
                })
                .returning();
            return rows[0] ?? null;
        },

        /** Records the verified provider outcome and makes the asset `READY` (moderation PENDING). */
        async markReady(input: {
            readonly id: string;
            readonly bytes: number;
            readonly durationMs: number;
            readonly width: number;
            readonly height: number;
            readonly tx?: DrizzleClient;
        }): Promise<ListingVideoAssetRow | null> {
            const now = new Date();
            const rows = await (input.tx ?? getDb())
                .update(videoAssetTable)
                .set({
                    processingState: 'READY',
                    uploadEndedAt: now,
                    bytes: input.bytes,
                    durationMs: input.durationMs,
                    width: input.width,
                    height: input.height,
                    updatedAt: now
                })
                .where(
                    and(
                        eq(videoAssetTable.id, input.id),
                        eq(videoAssetTable.processingState, 'RESERVED'),
                        isNull(videoAssetTable.deletedAt)
                    )
                )
                .returning();
            return rows[0] ?? null;
        },

        /**
         * Releases the slot of a failed upload and queues the provider removal: a
         * compare-and-set on `RESERVED`, so a row that already became `READY` or was deleted
         * is left untouched.
         *
         * @returns The row this call claimed, or `null`. A caller may destroy the provider
         *   asset ONLY when this returns the row.
         */
        async markFailedAndQueueCleanup(input: {
            readonly id: string;
            readonly tx?: DrizzleClient;
        }): Promise<ListingVideoAssetRow | null> {
            const now = new Date();
            const rows = await (input.tx ?? getDb())
                .update(videoAssetTable)
                .set({
                    processingState: 'FAILED',
                    uploadEndedAt: now,
                    deletedAt: now,
                    providerDeletionPendingAt: now,
                    updatedAt: now
                })
                .where(
                    and(
                        eq(videoAssetTable.id, input.id),
                        eq(videoAssetTable.processingState, 'RESERVED'),
                        isNull(videoAssetTable.deletedAt)
                    )
                )
                .returning();
            return rows[0] ?? null;
        },

        /** Finds the live (not deleted) video of a listing. */
        async findLiveByListing(input: {
            readonly listingId: string;
        }): Promise<ListingVideoAssetRow | null> {
            const rows = await getDb()
                .select()
                .from(videoAssetTable)
                .where(
                    and(
                        eq(videoAssetTable.listingId, input.listingId),
                        isNull(videoAssetTable.deletedAt)
                    )
                )
                .limit(1);
            return rows[0] ?? null;
        },

        /** Finds a live, processed and approved asset for public projection. */
        async findPublicCandidate(input: {
            readonly listingId: string;
            readonly tx?: DrizzleClient;
        }): Promise<ListingVideoAssetRow | null> {
            const rows = await (input.tx ?? getDb())
                .select()
                .from(videoAssetTable)
                .where(
                    and(
                        eq(videoAssetTable.listingId, input.listingId),
                        eq(videoAssetTable.processingState, 'READY'),
                        eq(videoAssetTable.moderationState, 'APPROVED'),
                        isNull(videoAssetTable.deletedAt)
                    )
                )
                .limit(1);
            return rows[0] ?? null;
        },

        /** Lists the ready, live assets still waiting for a review, oldest first. */
        async listPendingReview(input: {
            readonly limit: number;
            readonly offset: number;
            readonly tx?: DrizzleClient;
        }) {
            const db = input.tx ?? getDb();
            const [rows, stats] = await Promise.all([
                pendingVideos({ db })
                    .orderBy(asc(videoAssetTable.createdAt), asc(videoAssetTable.id))
                    .limit(input.limit)
                    .offset(input.offset),
                readPendingReviewStats({ tx: db })
            ]);
            return { rows, total: stats.count };
        },

        /**
         * Records a review decision. Applies only to a live, ready asset of that listing: an in-flight delete
         * wins the race and answers `missing`.
         *
         * With `expectedState` it is ONE conditional write: it only matches while the asset still is in
         * the state the caller saw and differs from the decision. So of N concurrent decisions taken
         * over the same state exactly one writes, and the others answer `conflict` with the state the
         * asset is in now (HOS-4143). Without it the last decision applies.
         */
        async recordModeration(input: {
            readonly id: string;
            readonly listingId: string;
            readonly decision: VideoModerationDecision;
            readonly reviewerId: string;
            readonly rejectionReason: string | null;
            readonly expectedState?: VideoModerationDecision;
            readonly tx?: DrizzleClient;
        }): Promise<VideoModerationOutcome<ListingVideoAssetRow>> {
            const now = new Date();
            const db = input.tx ?? getDb();
            const reviewable = and(
                eq(videoAssetTable.id, input.id),
                eq(videoAssetTable.listingId, input.listingId),
                eq(videoAssetTable.processingState, 'READY'),
                isNull(videoAssetTable.deletedAt)
            );
            const [updated] = await db
                .update(videoAssetTable)
                .set({
                    moderationState: input.decision,
                    reviewedById: input.reviewerId,
                    reviewedAt: now,
                    rejectionReason: input.decision === 'REJECTED' ? input.rejectionReason : null,
                    updatedAt: now
                })
                .where(
                    input.expectedState === undefined
                        ? reviewable
                        : and(
                              reviewable,
                              eq(videoAssetTable.moderationState, input.expectedState),
                              ne(videoAssetTable.moderationState, input.decision)
                          )
                )
                .returning();
            if (updated) return { kind: 'updated', row: updated };
            const [current] = await db
                .select({ moderationState: videoAssetTable.moderationState })
                .from(videoAssetTable)
                .where(reviewable)
                .limit(1);
            return current
                ? { kind: 'conflict', currentState: current.moderationState }
                : { kind: 'missing' };
        },

        /**
         * Hides a live asset at once and queues the provider removal. A second call, or a
         * call on an asset already deleted, is a no-op (`null`).
         */
        async softDeleteAndQueueCleanup(input: {
            readonly id: string;
            readonly listingId: string;
            readonly tx?: DrizzleClient;
        }): Promise<ListingVideoAssetRow | null> {
            const now = new Date();
            const rows = await (input.tx ?? getDb())
                .update(videoAssetTable)
                .set({ deletedAt: now, providerDeletionPendingAt: now, updatedAt: now })
                .where(
                    and(
                        eq(videoAssetTable.id, input.id),
                        eq(videoAssetTable.listingId, input.listingId),
                        isNull(videoAssetTable.deletedAt)
                    )
                )
                .returning();
            return rows[0] ?? null;
        },

        /**
         * Lists the rows whose provider removal is not acknowledged yet: queued removals,
         * plus reservations abandoned before `staleBefore`.
         */
        async listCleanupBatch(input: {
            readonly limit: number;
            readonly staleBefore: Date;
        }): Promise<readonly ListingVideoAssetRow[]> {
            return getDb()
                .select()
                .from(videoAssetTable)
                .where(
                    and(
                        isNull(videoAssetTable.providerDeletedAt),
                        or(
                            isNotNull(videoAssetTable.providerDeletionPendingAt),
                            and(
                                eq(videoAssetTable.processingState, 'RESERVED'),
                                isNull(videoAssetTable.deletedAt),
                                lt(videoAssetTable.createdAt, input.staleBefore)
                            )
                        )
                    )
                )
                .orderBy(asc(videoAssetTable.updatedAt), asc(videoAssetTable.id))
                .limit(input.limit);
        },

        /** Moves attempted removals behind older work without changing queue state. */
        async recordCleanupAttempt(input: {
            readonly id: string;
            readonly attemptedAt: Date;
        }): Promise<void> {
            await getDb()
                .update(videoAssetTable)
                .set({ updatedAt: input.attemptedAt })
                .where(
                    and(
                        eq(videoAssetTable.id, input.id),
                        isNull(videoAssetTable.providerDeletedAt),
                        isNotNull(videoAssetTable.providerDeletionPendingAt),
                        lt(videoAssetTable.updatedAt, input.attemptedAt)
                    )
                );
        },

        /**
         * Claims abandoned reservations for removal (compare-and-set on `RESERVED`).
         *
         * @returns The ids this call claimed.
         */
        async queueStaleReservations(input: {
            readonly ids: readonly string[];
            readonly staleBefore: Date;
            readonly tx?: DrizzleClient;
        }): Promise<readonly string[]> {
            if (input.ids.length === 0) return [];
            const now = new Date();
            const rows = await (input.tx ?? getDb())
                .update(videoAssetTable)
                .set({
                    processingState: 'FAILED',
                    deletedAt: now,
                    providerDeletionPendingAt: now,
                    updatedAt: now
                })
                .where(
                    and(
                        inArray(videoAssetTable.id, [...input.ids]),
                        eq(videoAssetTable.processingState, 'RESERVED'),
                        isNull(videoAssetTable.deletedAt),
                        lt(videoAssetTable.createdAt, input.staleBefore)
                    )
                )
                .returning({ id: videoAssetTable.id });
            return rows.map((row) => row.id);
        },

        /** Records the provider acknowledgement (an already absent asset counts). */
        async markProviderDeleted(input: { readonly id: string }): Promise<void> {
            const now = new Date();
            await getDb()
                .update(videoAssetTable)
                .set({ providerDeletedAt: now, updatedAt: now })
                .where(
                    and(eq(videoAssetTable.id, input.id), isNull(videoAssetTable.providerDeletedAt))
                );
        }
    };
}

/** The hosted-video persistence of one listing vertical. */
export type ListingVideoAssetModel = ReturnType<typeof createListingVideoAssetModel>;

/** Hosted videos of venue listings (`venue_video_asset`). */
export const venueVideoAssetModel: ListingVideoAssetModel = createListingVideoAssetModel(
    venueVideoAssets,
    venues
);

/**
 * Hosted videos of experience listings (`experience_video_asset`). The cast only renames the
 * table type: the columns are the same builders (see {@link ListingVideoAssetTable}).
 */
export const experienceVideoAssetModel: ListingVideoAssetModel = createListingVideoAssetModel(
    // DRIZZLE-LIMITATION: pgTable types carry the table name, so two tables built from the same column builders are distinct types.
    experienceVideoAssets as unknown as ListingVideoAssetTable,
    experiences
);
