/**
 * @file owner-review-replies.ts
 * @description The owner's OWN replies to the reviews `list_reviews` returns
 * (HOS-2926, spec §5.5): the live reply of each review, in EVERY
 * moderation state, so the owner sees their `PENDING` and `REJECTED` replies
 * exactly as the "Reseñas recibidas" panel shows them.
 *
 * It is deliberately NOT the public view: the public page reads
 * `getPublicRepliesByReviewIds` (`APPROVED` only). The caller has already
 * established that every review is on one of the actor's listings.
 *
 * Only the replyable verticals have an owner reply (D-3: accommodation, and
 * since HOS-2707 venue and experience); other verticals are never looked up. A
 * review id is looked up in ITS vertical's reply table only. The model is built lazily: nothing here touches `@repo/db`
 * at import time.
 */

import {
    AccommodationReviewReplyModel,
    ExperienceReviewReplyModel,
    VenueReviewReplyModel
} from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import type { OwnerReviewModerationState } from './owner-review-reader';
import type { ReviewReplyVertical } from './review-reply-access';

let accommodationReplies: AccommodationReviewReplyModel | undefined;
let venueReplies: VenueReviewReplyModel | undefined;
let experienceReplies: ExperienceReviewReplyModel | undefined;

/** The reply model of a vertical, built on first use. */
function replyModelFor(vertical: ReviewReplyVertical) {
    if (vertical === VerticalEnum.VENUE) {
        venueReplies ??= new VenueReviewReplyModel();
        return venueReplies;
    }
    if (vertical === VerticalEnum.EXPERIENCE) {
        experienceReplies ??= new ExperienceReviewReplyModel();
        return experienceReplies;
    }
    accommodationReplies ??= new AccommodationReviewReplyModel();
    return accommodationReplies;
}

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
 * Reads the live replies of a set of reviews of ONE vertical, in every
 * moderation state, keyed by review id. A review without a live reply is
 * absent from the map.
 *
 * @param input.reviewIds - Review ids of that vertical, already known to be the actor's
 * @param input.vertical - The vertical of the reviews (accommodation by default)
 * @returns The live reply of each review that has one
 */
export async function readOwnerReviewReplies({
    reviewIds,
    vertical = VerticalEnum.ACCOMMODATION
}: {
    readonly reviewIds: readonly string[];
    readonly vertical?: ReviewReplyVertical;
}): Promise<ReadonlyMap<string, OwnerReviewReply>> {
    if (reviewIds.length === 0) {
        return new Map();
    }
    const rows = await replyModelFor(vertical).findOwnerViewByReviewIds({ reviewIds });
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
