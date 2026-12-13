/**
 * @file owner-review-replies.ts
 * @description The owner's OWN replies to the reviews `list_reviews` returns
 * (HOS-2926, spec §5.5): the live reply of each accommodation review, in EVERY
 * moderation state, so the owner sees their `PENDING` and `REJECTED` replies
 * exactly as the "Reseñas recibidas" panel shows them.
 *
 * It is deliberately NOT the public view: the public page reads
 * `getPublicRepliesByReviewIds` (`APPROVED` only). The caller has already
 * established that every review is on one of the actor's listings.
 *
 * Only accommodation reviews have an owner reply (D-3); other verticals are
 * never looked up. The model is built lazily: nothing here touches `@repo/db`
 * at import time.
 */

import { AccommodationReviewReplyModel } from '@repo/db';
import type { OwnerReviewModerationState } from './owner-review-reader';

let replies: AccommodationReviewReplyModel | undefined;

/** The owner's live reply to one review. */
export interface OwnerReviewReply {
    /** Reply id. */
    readonly id: string;
    /** The full reply text (the owner's own words, not third-party data). */
    readonly content: string;
    /** Moderation state: only `APPROVED` replies are public. */
    readonly moderationState: OwnerReviewModerationState;
    /** When the reply was written. */
    readonly createdAt: Date;
    /** When it was last edited, `null` when never. */
    readonly editedAt: Date | null;
}

/**
 * Reads the live replies of a set of accommodation reviews, in every
 * moderation state, keyed by review id. A review without a live reply is
 * absent from the map.
 *
 * @param input.reviewIds - Accommodation review ids, already known to be the actor's
 * @returns The live reply of each review that has one
 */
export async function readOwnerReviewReplies({
    reviewIds
}: {
    readonly reviewIds: readonly string[];
}): Promise<ReadonlyMap<string, OwnerReviewReply>> {
    if (reviewIds.length === 0) {
        return new Map();
    }
    replies ??= new AccommodationReviewReplyModel();
    const rows = await replies.findOwnerViewByReviewIds({ reviewIds });
    return new Map(
        rows.map((row) => [
            row.reviewId,
            {
                id: row.id,
                content: row.content,
                moderationState: row.moderationState as OwnerReviewModerationState,
                createdAt: new Date(row.createdAt),
                editedAt: row.editedAt === null ? null : new Date(row.editedAt)
            }
        ])
    );
}
