import { z } from 'zod';
import { PaginationResultSchema } from '../../common/pagination.schema.js';

/**
 * Schemas of the own-MP4 upload of an accommodation (HOS-2033).
 *
 * Three audiences, three shapes: the PUBLIC one (approved and ready assets only, no
 * state), the OWNER one (state, rejection reason and a private preview) and the REVIEW
 * one (queue entries for moderators).
 */

/** Processing state of a hosted video. */
export const AccommodationVideoProcessingStateSchema = z.enum(['RESERVED', 'READY', 'FAILED']);

/** Moderation state of a hosted video. */
export const AccommodationVideoModerationStateSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED']);

/** Typed refusal codes of the upload route (`error.reason`). */
export const AccommodationVideoUploadErrorReasonSchema = z.enum([
    'MISSING_FILE',
    'EMPTY_FILE',
    'FILE_TOO_LARGE',
    'INVALID_TYPE',
    'CORRUPT_FILE',
    'DURATION_UNKNOWN',
    'DURATION_TOO_LONG',
    'RESOLUTION_TOO_LARGE',
    'MULTIPLE_VIDEO_TRACKS',
    'FRAGMENTED_MP4',
    'VIDEO_QUOTA_REACHED',
    'VIDEO_UPLOAD_NOT_ENTITLED',
    'PROVIDER_VERIFICATION_FAILED',
    'PROVIDER_UPLOAD_FAILED'
]);

/** Public projection of an approved, ready hosted video. */
export const AccommodationHostedVideoPublicSchema = z.object({
    id: z.string().uuid(),
    durationSeconds: z.number().int().positive(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    /** Signed MP4 rendition; the browser fetches it only after the visitor presses play. */
    playbackUrl: z.string().url(),
    /** Poster frame shown until then. */
    posterUrl: z.string().url()
});

/** Owner view of the hosted video of one listing. */
export const AccommodationVideoAssetOwnerSchema = z.object({
    id: z.string().uuid(),
    processingState: AccommodationVideoProcessingStateSchema,
    moderationState: AccommodationVideoModerationStateSchema,
    durationSeconds: z.number().int().positive().nullable(),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    bytes: z.number().int().nonnegative().nullable(),
    rejectionReason: z.string().nullable(),
    createdAt: z.string(),
    /** Private preview URLs (owner only, `no-store`); null until the asset is ready. */
    previewUrl: z.string().url().nullable(),
    posterUrl: z.string().url().nullable()
});

/** Response of the owner `GET`/`POST` video routes. */
export const AccommodationVideoUploadStatusSchema = z.object({
    video: AccommodationVideoAssetOwnerSchema.nullable()
});

/**
 * Response of the owner `GET` video routes. `publiclyVisible` says whether the public read
 * would serve the video: `false` when there is none, it is not approved yet, or the owner's
 * plan or add-on no longer grants it (an entitlement read that fails also answers `false`).
 * It does not look at the listing's own publication status.
 */
export const AccommodationVideoOwnerStatusSchema = AccommodationVideoUploadStatusSchema.extend({
    publiclyVisible: z.boolean()
});

/** Review queue entry (admin). Preview URLs are private. */
export const AccommodationVideoReviewItemSchema = AccommodationVideoAssetOwnerSchema.extend({
    accommodationId: z.string().uuid()
});

/** Listing and owner details shared by admin review queues. */
const reviewContext = {
    listing: z.object({ id: z.uuid(), name: z.string(), slug: z.string() }),
    owner: z.object({ id: z.uuid(), displayName: z.string().nullable() })
};
const reviewPagination = PaginationResultSchema(z.unknown()).shape.pagination;

/** Review queue page of an accommodation, enriched independently of PATCH. */
export const AccommodationVideoReviewListSchema = z.object({
    items: z.array(AccommodationVideoReviewItemSchema.extend(reviewContext)),
    pagination: reviewPagination
});

/** Admin moderation body. */
export const AccommodationVideoModerationBodySchema = z
    .object({
        decision: z.enum(['APPROVED', 'REJECTED', 'PENDING']),
        rejectionReason: z.string().trim().min(1).max(500).optional(),
        /**
         * The state the moderator saw (HOS-4143). A video that is no longer in it answers 409
         * `MODERATION_ALREADY_RESOLVED` and nothing is written. Without it the decision applies
         * over whatever state the video is in.
         */
        expectedState: z.enum(['APPROVED', 'REJECTED', 'PENDING']).optional()
    })
    .refine((value) => value.decision !== 'REJECTED' || value.rejectionReason !== undefined, {
        message: 'A rejection needs a reason',
        path: ['rejectionReason']
    });

/** Path id of one hosted video. */
export const AccommodationVideoAssetIdSchema = z.string().uuid();

export type AccommodationHostedVideoPublic = z.infer<typeof AccommodationHostedVideoPublicSchema>;
export type AccommodationVideoAssetOwner = z.infer<typeof AccommodationVideoAssetOwnerSchema>;
export type AccommodationVideoUploadErrorReason = z.infer<
    typeof AccommodationVideoUploadErrorReasonSchema
>;
export type AccommodationVideoModerationBody = z.infer<
    typeof AccommodationVideoModerationBodySchema
>;

/*
 * HOS-3066: venue and experience listings take the same own MP4 with the same rules, so the
 * three verticals share these shapes. The neutral names below are what non-accommodation
 * code imports; they are the SAME schemas, not copies.
 */

/** Public projection of an approved, ready hosted video of any listing vertical. */
export const ListingHostedVideoPublicSchema = AccommodationHostedVideoPublicSchema;

/**
 * The `hostedVideo` field the venue and experience public payloads spread in (HOS-3066): the
 * own MP4 of the listing, the same projection accommodation publishes (HOS-2033). Present only
 * when the asset is READY and APPROVED, not deleted, and the OWNER holds the vertical's
 * `can_upload_<vertical>_video` key (plan or listing add-on): owner-derived, never
 * viewer-derived, because the payload is shared-cached. Detail routes only.
 */
export const ListingHostedVideoPublicFields = {
    hostedVideo: ListingHostedVideoPublicSchema.optional()
} as const;

/** Owner view of the hosted video of any listing vertical. */
export const ListingVideoAssetOwnerSchema = AccommodationVideoAssetOwnerSchema;

/** Response of the owner `GET`/`POST` video routes of any listing vertical. */
export const ListingVideoUploadStatusSchema = AccommodationVideoUploadStatusSchema;

/** Response of the owner `GET` video routes of any listing vertical. */
export const ListingVideoOwnerStatusSchema = AccommodationVideoOwnerStatusSchema;

/** Path id of one hosted video of any listing vertical. */
export const ListingVideoAssetIdSchema = AccommodationVideoAssetIdSchema;

/** Admin review queue entry of a venue or experience video. Preview URLs are private. */
export const ListingVideoReviewItemSchema = AccommodationVideoAssetOwnerSchema.extend({
    listingId: z.string().uuid()
});

/** Admin review queue page of a venue or experience vertical. */
export const ListingVideoReviewListSchema = z.object({
    items: z.array(ListingVideoReviewItemSchema.extend(reviewContext)),
    pagination: reviewPagination
});

/** Admin moderation body of a hosted video of any listing vertical. */
export const ListingVideoModerationBodySchema = AccommodationVideoModerationBodySchema;

/** Public projection of an approved, ready hosted video of any listing vertical. */
export type ListingHostedVideoPublic = AccommodationHostedVideoPublic;
/** Owner view of the hosted video of any listing vertical (private preview URLs). */
export type ListingVideoAssetOwner = AccommodationVideoAssetOwner;
/** Why an own-video upload of any listing vertical was refused. */
export type ListingVideoUploadErrorReason = AccommodationVideoUploadErrorReason;
/** Admin review queue entry of a venue or experience video. */
export type ListingVideoReviewItem = z.infer<typeof ListingVideoReviewItemSchema>;
