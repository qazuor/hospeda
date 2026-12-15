import { VerticalEnum } from '@repo/schemas';
import { type SQL, sql } from 'drizzle-orm';
import { experienceReviews } from '../../schemas/experience/experience_review.dbschema.ts';
import { experienceReviewReplies } from '../../schemas/experience/experience_review_reply.dbschema.ts';
import { venueReviews } from '../../schemas/venue/venue_review.dbschema.ts';
import { venueReviewReplies } from '../../schemas/venue/venue_review_reply.dbschema.ts';
import { listingReviewsShownCondition } from './listing-reviews-shown.ts';

/**
 * The extra conditions that turn a read of `venue_reviews` or
 * `experience_reviews` into the "unanswered" set an owner can still reply to
 * (HOS-2707): the review carries no LIVE reply (a soft-deleted reply frees the
 * slot) and its listing is not purged. Pass them as `additionalConditions` next
 * to the `APPROVED` + `ACTIVE` + not-deleted filters. Sibling of
 * `accommodationReviewUnansweredConditions`.
 *
 * @param input.vertical - `venue` or `experience`
 * @returns The SQL conditions, to be AND-ed with the caller's own filters
 */
export function listingReviewUnansweredConditions(input: {
    readonly vertical: 'venue' | 'experience';
}): readonly SQL[] {
    if (input.vertical === 'venue') {
        return [
            sql`NOT EXISTS (
                SELECT 1 FROM ${venueReviewReplies} AS "live_reply"
                WHERE "live_reply"."review_id" = ${venueReviews.id}
                AND "live_reply"."deleted_at" IS NULL
            )`,
            listingReviewsShownCondition({ vertical: VerticalEnum.VENUE })
        ];
    }
    return [
        sql`NOT EXISTS (
            SELECT 1 FROM ${experienceReviewReplies} AS "live_reply"
            WHERE "live_reply"."review_id" = ${experienceReviews.id}
            AND "live_reply"."deleted_at" IS NULL
        )`,
        listingReviewsShownCondition({ vertical: VerticalEnum.EXPERIENCE })
    ];
}
