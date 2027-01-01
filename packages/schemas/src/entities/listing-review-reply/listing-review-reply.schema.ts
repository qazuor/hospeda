import { z } from 'zod';
import { BaseAuditFields } from '../../common/audit.schema.js';
import { EntityRefSchema } from '../../common/entity-ref.schema.js';
import { UserIdSchema } from '../../common/id.schema.js';
import { ModerationStatusEnumSchema } from '../../enums/moderation-status.schema.js';
import {
    ACCOMMODATION_REVIEW_REPLY_MAX,
    ACCOMMODATION_REVIEW_REPLY_MIN,
    AccommodationReviewReplyContentSchema
} from '../accommodationReview/accommodationReview.reply.schema.js';

/**
 * Owner replies to reviews of venues and experiences (HOS-2707).
 *
 * Same right of response accommodation has (HOS-2199), so the bounds and the
 * content schema are the accommodation ones: ONE definition of what a reply is.
 */

/** Minimum characters of an owner's reply to a review. */
export const LISTING_REVIEW_REPLY_MIN = ACCOMMODATION_REVIEW_REPLY_MIN;
/** Maximum characters of an owner's reply to a review. */
export const LISTING_REVIEW_REPLY_MAX = ACCOMMODATION_REVIEW_REPLY_MAX;
/** Body text of an owner's reply. Trimmed, then bounded on both ends. */
export const ListingReviewReplyContentSchema = AccommodationReviewReplyContentSchema;

const uuid = z.string().uuid({ message: 'zodError.common.id.invalidUuid' });

/**
 * ListingReviewReplySchema: the owner's single, editable answer to a review of
 * their venue or experience. One LIVE reply per review.
 */
export const ListingReviewReplySchema = z.object({
    id: uuid,
    /** The review being answered. */
    reviewId: uuid,
    /** The owner who wrote it, frozen at writing time. */
    authorUserId: UserIdSchema,
    content: ListingReviewReplyContentSchema,
    /** Born APPROVED unless the content filter flags it. */
    moderationState: ModerationStatusEnumSchema,
    moderatedById: UserIdSchema.nullish(),
    moderatedAt: z.coerce.date().nullish(),
    moderationReason: z.string().nullish(),
    /** Set once the reply has been edited; null while as first written. */
    editedAt: z.coerce.date().nullish(),
    ...BaseAuditFields
});
/** A venue or experience review reply. */
export type ListingReviewReply = z.infer<typeof ListingReviewReplySchema>;
/** A reply to a venue review. */
export type VenueReviewReply = ListingReviewReply;
/** Schema of a reply to a venue review. */
export const VenueReviewReplySchema = ListingReviewReplySchema;
/** A reply to an experience review. */
export type ExperienceReviewReply = ListingReviewReply;
/** Schema of a reply to an experience review. */
export const ExperienceReviewReplySchema = ListingReviewReplySchema;

/** Request body to write or edit a reply. */
export const ListingReviewReplyBodySchema = z.object({ content: ListingReviewReplyContentSchema });
export type ListingReviewReplyBody = z.infer<typeof ListingReviewReplyBodySchema>;

/** The reply as the public listing page shows it. No author, no moderation data. */
export const ListingReviewReplyPublicSchema = z.object({
    content: z.string(),
    createdAt: z.coerce.date(),
    /** Non-null once edited, so the page can label it. */
    editedAt: z.coerce.date().nullable()
});
export type ListingReviewReplyPublic = z.infer<typeof ListingReviewReplyPublicSchema>;

/** The reply as its own author sees it (adds the moderation state). */
export const ListingReviewReplyOwnerSchema = ListingReviewReplyPublicSchema.extend({
    id: z.string().uuid(),
    reviewId: z.string().uuid(),
    /** PENDING means the filter flagged it: the author sees it, the public does not. */
    moderationState: ModerationStatusEnumSchema
});
export type ListingReviewReplyOwner = z.infer<typeof ListingReviewReplyOwnerSchema>;

/** Query of the owner's per-listing received-reviews list. */
export const ListingReceivedReviewsQuerySchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(10),
    /** Only reviews with no live reply. Accepts the raw query string or a boolean. */
    unanswered: z
        .union([z.boolean(), z.enum(['true', 'false'])])
        .optional()
        .transform((v) => v === true || v === 'true')
});
export type ListingReceivedReviewsQuery = z.infer<typeof ListingReceivedReviewsQuerySchema>;

/** One review received on a venue or experience the actor owns. */
export const ListingReceivedReviewSchema = z.object({
    id: z.string().uuid(),
    title: z.string().nullable(),
    content: z.string().nullable(),
    averageRating: z.number(),
    createdAt: z.coerce.date(),
    reviewerName: z.string().nullable(),
    /** The live reply, when one exists. */
    reply: ListingReviewReplyOwnerSchema.nullable()
});
export type ListingReceivedReview = z.infer<typeof ListingReceivedReviewSchema>;

/** The two verticals whose owners get the owner-wide received-reviews list (HOS-3050). */
export const ListingOwnerReviewsVerticalSchema = z.enum(['venue', 'experience']);
/** A vertical with an owner-wide received-reviews list: `venue` or `experience`. */
export type ListingOwnerReviewsVertical = z.infer<typeof ListingOwnerReviewsVerticalSchema>;

/** Query of the owner-wide received-reviews list: every listing of one vertical. */
export const ListingOwnerReceivedReviewsQuerySchema = ListingReceivedReviewsQuerySchema.extend({
    vertical: ListingOwnerReviewsVerticalSchema
});
/** Parsed query of the owner-wide received-reviews list (`vertical`, paging, `unanswered`). */
export type ListingOwnerReceivedReviewsQuery = z.infer<
    typeof ListingOwnerReceivedReviewsQuerySchema
>;

/** One received review plus the listing it is on (owner-wide list). */
export const ListingOwnerReceivedReviewSchema = ListingReceivedReviewSchema.extend({
    listingId: z.string().uuid(),
    listingName: z.string(),
    listingSlug: z.string()
});
/** One received review plus the id, name and slug of the listing it is on. */
export type ListingOwnerReceivedReview = z.infer<typeof ListingOwnerReceivedReviewSchema>;

/** Query of the admin moderation queue for owner replies. */
export const ListingReviewReplyAdminListQuerySchema = z.object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    /** Narrow to the replies of one listing. */
    listingId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }).optional(),
    /** Keep only replies in this moderation state. */
    moderationState: ModerationStatusEnumSchema.optional()
});
export type ListingReviewReplyAdminListQuery = z.infer<
    typeof ListingReviewReplyAdminListQuerySchema
>;

/** One owner reply as the admin moderation queue shows it, with its review context. */
export const ListingReviewReplyAdminItemSchema = z.object({
    id: z.string().uuid(),
    reviewId: z.string().uuid(),
    content: ListingReviewReplyContentSchema,
    moderationState: ModerationStatusEnumSchema,
    moderationReason: z.string().nullable(),
    moderatedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    editedAt: z.coerce.date().nullable(),
    listingId: z.string().uuid(),
    reviewTitle: z.string().nullable(),
    reviewContent: z.string().nullable(),
    reviewAverageRating: z.number(),
    reviewerName: z.string().nullable(),
    target: EntityRefSchema.optional()
});
export type ListingReviewReplyAdminItem = z.infer<typeof ListingReviewReplyAdminItemSchema>;
