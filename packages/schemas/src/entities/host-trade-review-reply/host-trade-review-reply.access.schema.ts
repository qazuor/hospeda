import type { z } from 'zod';
import { EntityRefSchema } from '../../common/entity-ref.schema.js';
import { HostTradeReviewSchema } from '../host-trade-review/host-trade-review.schema.js';
import { HostTradeReviewReplySchema } from './host-trade-review-reply.schema.js';

/**
 * @file host-trade-review-reply.access.schema.ts
 * @description Read tiers for review replies (HOS-376).
 *
 * Two tiers, and the missing one is deliberate: the host-trades routes have no
 * public surface (§7.5), so a reply is only ever served to a signed-in host
 * reading the directory, to the provider who wrote it, or to an admin
 * moderating. Same note as `host-trade-review.access.schema.ts`.
 */

/**
 * PROTECTED ACCESS SCHEMA
 *
 * What the PROVIDER needs to understand the state of his own answer — the
 * write path's response shape and his own panel, nothing else.
 *
 * The DIRECTORY used to read this too, and no longer does (HOS-1067): it
 * declares its own narrower shape, because the two readers want opposite
 * things from `moderationState`. Serving both from here made the directory
 * demand fields its query never projected, and every answered provider
 * returned 500. Do not point a directory-side read back at this tier.
 *
 * `moderationState` stays IN because a reply is born PENDING: without it the
 * provider's panel could not tell him his answer is awaiting review rather than
 * lost, which is the single most likely thing for him to misread (T-051).
 * `reviewEditedAfterReply` stays IN because it drives the banner the reply is
 * rendered with (AC-22).
 *
 * The moderator's identity and their private reason stay OUT, matching the
 * review tier. Note the consequence: the REASON for a rejection reaches its
 * author through the `reply-moderated` email (AC-24), not through this shape.
 * Showing it in the provider's panel as well would need a deliberate widening
 * here, not an accidental one.
 *
 * `authorUserId` stays OUT too. The reply is attributable to the LISTING, which
 * the reader already has; mapping it to the natural person behind the business
 * is data no reader of a reply needs to render.
 */
export const HostTradeReviewReplyProtectedSchema = HostTradeReviewReplySchema.pick({
    id: true,
    reviewId: true,
    content: true,
    moderationState: true,
    reviewEditedAfterReply: true,
    createdAt: true,
    updatedAt: true
});

/** Inferred type for {@link HostTradeReviewReplyProtectedSchema}. */
export type HostTradeReviewReplyProtected = z.infer<typeof HostTradeReviewReplyProtectedSchema>;

/**
 * ADMIN ACCESS SCHEMA
 *
 * The full row, including who moderated it and why — which is what the
 * moderation queue screen is for (G-5).
 */
export const HostTradeReviewReplyAdminSchema = HostTradeReviewReplySchema;

/** Inferred type for {@link HostTradeReviewReplyAdminSchema}. */
export type HostTradeReviewReplyAdmin = z.infer<typeof HostTradeReviewReplyAdminSchema>;

/**
 * One row of the reply moderation queue (HOS-4586): the reply plus the provider it speaks for, who
 * wrote it and the review it answers. They travel with the row because the row carries the approve
 * and reject buttons.
 */
export const HostTradeReviewReplyAdminListItemSchema = HostTradeReviewReplyAdminSchema.extend({
    /** The provider the reply speaks for. */
    provider: EntityRefSchema,
    /** The account that wrote the reply. */
    author: EntityRefSchema,
    /** The review being answered. A withdrawn one keeps its text and carries `deletedAt`. */
    review: HostTradeReviewSchema.pick({
        overallRating: true,
        content: true,
        createdAt: true,
        deletedAt: true
    }).extend({
        /** The host who wrote the review. */
        author: EntityRefSchema
    })
});

/** Inferred type for {@link HostTradeReviewReplyAdminListItemSchema}. */
export type HostTradeReviewReplyAdminListItem = z.infer<
    typeof HostTradeReviewReplyAdminListItemSchema
>;
