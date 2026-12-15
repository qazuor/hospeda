/**
 * @file review-reply-access.ts
 * @description The listing-access step of `reply_review` (HOS-2926, spec §5.1):
 * the very decision the panel route
 * `POST /api/v1/protected/{accommodations|venues|experiences}/:id/reviews/:reviewId/reply`
 * makes through its `listingAccess` declaration, run for a tool call (HOS-2707
 * added venue and experience).
 *
 * `decideListingAccess` with operation `EDIT` (a lapsed coverage stops it at
 * step 5) and the `respond_reviews` capability (step 6), owner-only: a foreign
 * or missing listing is the uniform not-found, never a staff action. Every
 * other refusal (no capability, lapsed coverage) is thrown as the route throws
 * it, a `ServiceError` the tool executor maps and links to plans or the
 * subscription. Sibling of `authorizeOwnerEdit` (`../listing/listing-owner-write.ts`),
 * which declares no capability.
 */

import { VerticalEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import {
    decideListingAccess,
    type ListingAccessWithSections,
    throwListingAccessRefusal
} from '../../../middlewares/listing-access';
import { notFound } from '../listing/listing-owner-write';
import type { ToolHandlerResult } from '../tool-definition';

/** The entitlement that sells the right to answer reviews (same key as the route). */
export const RESPOND_REVIEWS_KEY = 'respond_reviews';

/** The id path param of each replyable vertical's reply route. */
const REPLY_ID_PARAM = {
    [VerticalEnum.ACCOMMODATION]: 'accommodationId',
    [VerticalEnum.VENUE]: 'venueId',
    [VerticalEnum.EXPERIENCE]: 'experienceId'
} as const;

/** A vertical whose reviews can be replied to. */
export type ReviewReplyVertical = keyof typeof REPLY_ID_PARAM;

/** The reply route's listing-access declaration, per vertical (same as the routes'). */
function replyAccess(vertical: ReviewReplyVertical): ListingAccessWithSections {
    return {
        vertical,
        operation: 'EDIT',
        idParam: REPLY_ID_PARAM[vertical],
        capabilities: [RESPOND_REVIEWS_KEY]
    };
}

/**
 * Runs the reply route's listing-access step, owner-only.
 *
 * @param input.actor - The caller
 * @param input.vertical - The reviewed listing's vertical
 * @param input.listingId - The listing the review is on
 * @returns `undefined` when allowed, the uniform not-found for a foreign or
 *   missing listing; any other refusal is thrown
 */
export async function authorizeReviewReply(input: {
    readonly actor: Actor;
    readonly vertical: ReviewReplyVertical;
    readonly listingId: string;
}): Promise<ToolHandlerResult<never> | undefined> {
    const config = replyAccess(input.vertical);
    const decision = await decideListingAccess({
        actor: input.actor,
        listingId: input.listingId,
        config,
        tier: 'protected',
        body: {},
        ownerOnly: true
    });
    if (decision === null) {
        return notFound(); // never for EDIT; fail closed
    }
    const { result, subjectId, ports } = decision;
    if (result.allowed) {
        return undefined;
    }
    if (result.reason === 'NOT_FOUND') {
        return notFound();
    }
    return throwListingAccessRefusal({ config, result, subjectId, ports });
}
