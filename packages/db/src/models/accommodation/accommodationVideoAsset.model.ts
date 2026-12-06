import { and, asc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import {
    accommodationVideoAssets,
    type SelectAccommodationVideoAsset
} from '../../schemas/accommodation/accommodation_video_asset.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Moderation decisions an admin can record on a hosted video. */
export type VideoModerationDecision = 'APPROVED' | 'REJECTED' | 'PENDING';

/**
 * Persistence of hosted accommodation videos (HOS-2033).
 *
 * Every finder that feeds a read excludes soft-deleted rows. The slot reservation relies on
 * the partial unique index `uq_accommodation_video_asset_live_slot`, so two concurrent
 * uploads cannot both obtain the slot: the loser's insert is a no-op and `reserveSlot`
 * returns `null`.
 */
export const accommodationVideoAssetModel = {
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
     * Releases the slot of a failed upload and queues the provider removal, in one
     * statement (the provider may already hold bytes). Idempotent.
     */
    async markFailedAndQueueCleanup(input: { readonly id: string }): Promise<void> {
        const now = new Date();
        await getDb()
            .update(accommodationVideoAssets)
            .set({
                processingState: 'FAILED',
                deletedAt: now,
                providerDeletionPendingAt: now,
                updatedAt: now
            })
            .where(
                and(
                    eq(accommodationVideoAssets.id, input.id),
                    isNull(accommodationVideoAssets.deletedAt)
                )
            );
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

    /** Finds a live asset by id and accommodation, hiding nothing: used by moderation. */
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
    }): Promise<readonly SelectAccommodationVideoAsset[]> {
        return getDb()
            .select()
            .from(accommodationVideoAssets)
            .where(
                and(
                    eq(accommodationVideoAssets.moderationState, 'PENDING'),
                    eq(accommodationVideoAssets.processingState, 'READY'),
                    isNull(accommodationVideoAssets.deletedAt)
                )
            )
            .orderBy(asc(accommodationVideoAssets.createdAt))
            .limit(input.limit)
            .offset(input.offset);
    },

    /**
     * Records a review decision. Applies only to a live, ready asset: an in-flight delete
     * wins the race (the row is already hidden) and the decision is a no-op (`null`).
     */
    async recordModeration(input: {
        readonly id: string;
        readonly accommodationId: string;
        readonly decision: VideoModerationDecision;
        readonly reviewerId: string;
        readonly rejectionReason: string | null;
        readonly tx?: DrizzleClient;
    }): Promise<SelectAccommodationVideoAsset | null> {
        const now = new Date();
        const rows = await (input.tx ?? getDb())
            .update(accommodationVideoAssets)
            .set({
                moderationState: input.decision,
                reviewedById: input.reviewerId,
                reviewedAt: now,
                rejectionReason: input.decision === 'REJECTED' ? input.rejectionReason : null,
                updatedAt: now
            })
            .where(
                and(
                    eq(accommodationVideoAssets.id, input.id),
                    eq(accommodationVideoAssets.accommodationId, input.accommodationId),
                    eq(accommodationVideoAssets.processingState, 'READY'),
                    isNull(accommodationVideoAssets.deletedAt)
                )
            )
            .returning();
        return rows[0] ?? null;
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
            .orderBy(asc(accommodationVideoAssets.createdAt))
            .limit(input.limit);
    },

    /**
     * Queues the removal of a stale reservation: hides it and marks it pending so the same
     * cleanup path handles it.
     */
    async queueStaleReservations(input: { readonly ids: readonly string[] }): Promise<void> {
        if (input.ids.length === 0) return;
        const now = new Date();
        await getDb()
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
                    isNull(accommodationVideoAssets.deletedAt)
                )
            );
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
