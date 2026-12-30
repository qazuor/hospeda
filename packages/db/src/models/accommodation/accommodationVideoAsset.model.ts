import { and, asc, count, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import {
    accommodationVideoAssets,
    type SelectAccommodationVideoAsset
} from '../../schemas/accommodation/accommodation_video_asset.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Moderation decisions an admin can record on a hosted video. */
export type VideoModerationDecision = 'APPROVED' | 'REJECTED' | 'PENDING';

/**
 * What a moderation decision did: it applied, somebody else had already resolved the video, or
 * there is no live, processed video with that id on that listing.
 */
export type VideoModerationOutcome<Row> =
    | { readonly kind: 'updated'; readonly row: Row }
    | {
          readonly kind: 'conflict';
          readonly currentState: Row extends { moderationState: infer S } ? S : never;
      }
    | { readonly kind: 'missing' };

function pendingVideos({ db }: { readonly db: DrizzleClient }) {
    return db
        .select({
            asset: accommodationVideoAssets,
            listing: {
                id: accommodations.id,
                name: accommodations.name,
                slug: accommodations.slug
            },
            owner: { id: users.id, displayName: users.displayName }
        })
        .from(accommodationVideoAssets)
        .innerJoin(accommodations, eq(accommodations.id, accommodationVideoAssets.accommodationId))
        .innerJoin(users, eq(users.id, accommodations.ownerId))
        .where(
            and(
                eq(accommodationVideoAssets.moderationState, 'PENDING'),
                eq(accommodationVideoAssets.processingState, 'READY'),
                isNull(accommodationVideoAssets.deletedAt)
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
                accommodationVideoAssets.createdAt
            )
        })
        .from(pending);
    return { count: row?.count ?? 0, oldestAt: row?.oldestAt ?? null };
}

/**
 * Persistence of hosted accommodation videos (HOS-2033).
 *
 * Every finder that feeds a read excludes soft-deleted rows. The slot reservation relies on
 * the partial unique index `uq_accommodation_video_asset_live_slot`, so two concurrent
 * uploads cannot both obtain the slot: the loser's insert is a no-op and `reserveSlot`
 * returns `null`.
 */
export const accommodationVideoAssetModel = {
    /** Counts the records shown in the pending accommodation video review queue. */
    readPendingReviewStats,
    /**
     * Atomically reserves the single live slot of an accommodation, BEFORE any provider
     * call. The provider public id is chosen by the caller so a crash is cleanable.
     *
     * @returns The reserved row, or `null` when the slot is already taken.
     */
    async reserveSlot(input: {
        readonly accommodationId: string;
        readonly providerPublicId: string;
        readonly tx?: DrizzleClient;
    }): Promise<SelectAccommodationVideoAsset | null> {
        const rows = await (input.tx ?? getDb())
            .insert(accommodationVideoAssets)
            .values({
                accommodationId: input.accommodationId,
                providerPublicId: input.providerPublicId
            })
            .onConflictDoNothing({
                target: accommodationVideoAssets.accommodationId,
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
    }): Promise<SelectAccommodationVideoAsset | null> {
        const rows = await (input.tx ?? getDb())
            .update(accommodationVideoAssets)
            .set({
                processingState: 'READY',
                uploadEndedAt: new Date(),
                bytes: input.bytes,
                durationMs: input.durationMs,
                width: input.width,
                height: input.height,
                updatedAt: new Date()
            })
            .where(
                and(
                    eq(accommodationVideoAssets.id, input.id),
                    eq(accommodationVideoAssets.processingState, 'RESERVED'),
                    isNull(accommodationVideoAssets.deletedAt)
                )
            )
            .returning();
        return rows[0] ?? null;
    },

    /**
     * Releases the slot of a failed upload and queues the provider removal, in one statement.
     * It is a compare-and-set on `RESERVED`: a row that already became `READY` (for instance
     * because the `markReady` response was lost after it committed) or was deleted is left
     * untouched.
     *
     * @returns The row this call claimed, or `null` when it was not RESERVED any more. A
     *   caller may destroy the provider asset ONLY when this returns the row.
     */
    async markFailedAndQueueCleanup(input: {
        readonly id: string;
        readonly tx?: DrizzleClient;
    }): Promise<SelectAccommodationVideoAsset | null> {
        const now = new Date();
        const rows = await (input.tx ?? getDb())
            .update(accommodationVideoAssets)
            .set({
                processingState: 'FAILED',
                // The caller invokes this after the upload request ended (failed or verified).
                uploadEndedAt: now,
                deletedAt: now,
                providerDeletionPendingAt: now,
                updatedAt: now
            })
            .where(
                and(
                    eq(accommodationVideoAssets.id, input.id),
                    eq(accommodationVideoAssets.processingState, 'RESERVED'),
                    isNull(accommodationVideoAssets.deletedAt)
                )
            )
            .returning();
        return rows[0] ?? null;
    },

    /** Finds the live (not deleted) video of an accommodation. */
    async findLiveByAccommodation(input: {
        readonly accommodationId: string;
    }): Promise<SelectAccommodationVideoAsset | null> {
        const rows = await getDb()
            .select()
            .from(accommodationVideoAssets)
            .where(
                and(
                    eq(accommodationVideoAssets.accommodationId, input.accommodationId),
                    isNull(accommodationVideoAssets.deletedAt)
                )
            )
            .limit(1);
        return rows[0] ?? null;
    },

    /** Finds a live asset by id, scoped to its accommodation (authoritative lookup). */
    async findLiveByIdForAccommodation(input: {
        readonly id: string;
        readonly accommodationId: string;
    }): Promise<SelectAccommodationVideoAsset | null> {
        const rows = await getDb()
            .select()
            .from(accommodationVideoAssets)
            .where(
                and(
                    eq(accommodationVideoAssets.id, input.id),
                    eq(accommodationVideoAssets.accommodationId, input.accommodationId),
                    isNull(accommodationVideoAssets.deletedAt)
                )
            )
            .limit(1);
        return rows[0] ?? null;
    },

    /** Finds a live, processed and approved asset for public projection. */
    async findPublicCandidate(input: {
        readonly accommodationId: string;
        readonly tx?: DrizzleClient;
    }): Promise<SelectAccommodationVideoAsset | null> {
        const rows = await (input.tx ?? getDb())
            .select()
            .from(accommodationVideoAssets)
            .where(
                and(
                    eq(accommodationVideoAssets.accommodationId, input.accommodationId),
                    eq(accommodationVideoAssets.processingState, 'READY'),
                    eq(accommodationVideoAssets.moderationState, 'APPROVED'),
                    isNull(accommodationVideoAssets.deletedAt)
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
                .orderBy(asc(accommodationVideoAssets.createdAt), asc(accommodationVideoAssets.id))
                .limit(input.limit)
                .offset(input.offset),
            readPendingReviewStats({ tx: db })
        ]);
        return { rows, total: stats.count };
    },

    /**
     * Records a review decision. Applies only to a live, ready asset of that accommodation: an in-flight delete
     * wins the race and answers `missing`.
     *
     * With `expectedState` it is ONE conditional write: it only matches while the asset still is in
     * the state the caller saw and differs from the decision. So of N concurrent decisions taken
     * over the same state exactly one writes, and the others answer `conflict` with the state the
     * asset is in now (HOS-4143). Without it the last decision applies.
     */
    async recordModeration(input: {
        readonly id: string;
        readonly accommodationId: string;
        readonly decision: VideoModerationDecision;
        readonly reviewerId: string;
        readonly rejectionReason: string | null;
        readonly expectedState?: VideoModerationDecision;
        readonly tx?: DrizzleClient;
    }): Promise<VideoModerationOutcome<SelectAccommodationVideoAsset>> {
        const now = new Date();
        const db = input.tx ?? getDb();
        const reviewable = and(
            eq(accommodationVideoAssets.id, input.id),
            eq(accommodationVideoAssets.accommodationId, input.accommodationId),
            eq(accommodationVideoAssets.processingState, 'READY'),
            isNull(accommodationVideoAssets.deletedAt)
        );
        const [updated] = await db
            .update(accommodationVideoAssets)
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
                          eq(accommodationVideoAssets.moderationState, input.expectedState),
                          ne(accommodationVideoAssets.moderationState, input.decision)
                      )
            )
            .returning();
        if (updated) return { kind: 'updated', row: updated };
        const [current] = await db
            .select({ moderationState: accommodationVideoAssets.moderationState })
            .from(accommodationVideoAssets)
            .where(reviewable)
            .limit(1);
        return current
            ? { kind: 'conflict', currentState: current.moderationState }
            : { kind: 'missing' };
    },

    /**
     * Hides a live asset at once and queues the provider removal. A second call, or a call
     * on an asset already deleted, is a no-op (`null`): deleted media is never resurrected.
     */
    async softDeleteAndQueueCleanup(input: {
        readonly id: string;
        readonly accommodationId: string;
        readonly tx?: DrizzleClient;
    }): Promise<SelectAccommodationVideoAsset | null> {
        const now = new Date();
        const rows = await (input.tx ?? getDb())
            .update(accommodationVideoAssets)
            .set({ deletedAt: now, providerDeletionPendingAt: now, updatedAt: now })
            .where(
                and(
                    eq(accommodationVideoAssets.id, input.id),
                    eq(accommodationVideoAssets.accommodationId, input.accommodationId),
                    isNull(accommodationVideoAssets.deletedAt)
                )
            )
            .returning();
        return rows[0] ?? null;
    },

    /**
     * Lists the rows whose provider removal is not acknowledged yet: queued removals, plus
     * reservations abandoned before `staleBefore` (a crash between reserve and upload).
     */
    async listCleanupBatch(input: {
        readonly limit: number;
        readonly staleBefore: Date;
    }): Promise<readonly SelectAccommodationVideoAsset[]> {
        return getDb()
            .select()
            .from(accommodationVideoAssets)
            .where(
                and(
                    isNull(accommodationVideoAssets.providerDeletedAt),
                    or(
                        isNotNull(accommodationVideoAssets.providerDeletionPendingAt),
                        and(
                            eq(accommodationVideoAssets.processingState, 'RESERVED'),
                            isNull(accommodationVideoAssets.deletedAt),
                            lt(accommodationVideoAssets.createdAt, input.staleBefore)
                        )
                    )
                )
            )
            .orderBy(asc(accommodationVideoAssets.updatedAt), asc(accommodationVideoAssets.id))
            .limit(input.limit);
    },

    /** Moves attempted removals behind older work without changing queue or settlement state. */
    async recordCleanupAttempt(input: {
        readonly id: string;
        readonly attemptedAt: Date;
    }): Promise<void> {
        await getDb()
            .update(accommodationVideoAssets)
            .set({ updatedAt: input.attemptedAt })
            .where(
                and(
                    eq(accommodationVideoAssets.id, input.id),
                    isNull(accommodationVideoAssets.providerDeletedAt),
                    isNotNull(accommodationVideoAssets.providerDeletionPendingAt),
                    lt(accommodationVideoAssets.updatedAt, input.attemptedAt)
                )
            );
    },

    /**
     * Claims abandoned reservations for removal: hides them and marks them pending so the same
     * cleanup path handles them. It is a compare-and-set on the state: a row that moved to
     * `READY` (or was deleted) after it was listed is NOT touched, and only the rows this
     * statement actually claimed are returned, so the caller never destroys an asset a
     * concurrent upload just completed.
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
            .update(accommodationVideoAssets)
            .set({
                processingState: 'FAILED',
                deletedAt: now,
                providerDeletionPendingAt: now,
                updatedAt: now
            })
            .where(
                and(
                    inArray(accommodationVideoAssets.id, [...input.ids]),
                    eq(accommodationVideoAssets.processingState, 'RESERVED'),
                    isNull(accommodationVideoAssets.deletedAt),
                    lt(accommodationVideoAssets.createdAt, input.staleBefore)
                )
            )
            .returning({ id: accommodationVideoAssets.id });
        return rows.map((row) => row.id);
    },

    /** Records the provider acknowledgement (an already absent asset counts). */
    async markProviderDeleted(input: { readonly id: string }): Promise<void> {
        const now = new Date();
        await getDb()
            .update(accommodationVideoAssets)
            .set({ providerDeletedAt: now, updatedAt: now })
            .where(
                and(
                    eq(accommodationVideoAssets.id, input.id),
                    isNull(accommodationVideoAssets.providerDeletedAt)
                )
            );
    }
};
