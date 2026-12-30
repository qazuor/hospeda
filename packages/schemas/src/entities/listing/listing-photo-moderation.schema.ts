import { z } from 'zod';
import { VerticalEnum } from '../../enums/vertical.enum.js';

/** Kinds of listing whose photos go through the approval queue. */
export const ListingPhotoVerticalSchema = z.enum([
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
]);

/** Query of the admin queue of photos that wait for approval (HOS-4146). */
export const AdminPendingListingPhotoQuerySchema = z.object({
    /** One kind of listing. Without it, the three. */
    vertical: ListingPhotoVerticalSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20)
});

/** A person named in the queue. The name is null when the account has none. */
const PhotoQueuePersonSchema = z.object({
    id: z.string().uuid(),
    displayName: z.string().nullable()
});

/** One photo that waits for approval, with its listing, owner and uploader. */
export const AdminPendingListingPhotoSchema = z.object({
    id: z.string().uuid(),
    vertical: ListingPhotoVerticalSchema,
    url: z.string(),
    caption: z.string().nullable(),
    alt: z.string().nullable(),
    createdAt: z.iso.datetime(),
    /** Null when nobody recorded who uploaded the photo. */
    uploadedBy: PhotoQueuePersonSchema.nullable(),
    isCoverProposal: z.boolean().optional(),
    listing: z.object({ id: z.string().uuid(), name: z.string(), slug: z.string() }),
    owner: PhotoQueuePersonSchema
});

/** Inferred query type of the photo approval queue. */
export type AdminPendingListingPhotoQuery = z.infer<typeof AdminPendingListingPhotoQuerySchema>;
/** Inferred item type of the photo approval queue. */
export type AdminPendingListingPhoto = z.infer<typeof AdminPendingListingPhotoSchema>;

const PhotoDecision = z.enum(['APPROVED', 'REJECTED']);

/** Moderation decision; rejected photos require a reason. */
export const ListingPhotoModerationBodySchema = z
    .object({
        decision: PhotoDecision,
        rejectionReason: z.string().trim().min(1).max(500).optional()
    })
    .strict()
    .refine(
        ({ decision, rejectionReason }) => decision !== 'REJECTED' || rejectionReason !== undefined,
        {
            path: ['rejectionReason'],
            message: 'A rejection reason is required'
        }
    );

/** Locates a photo in its listing vertical. */
export const ListingPhotoModerationParamsSchema = z.object({
    vertical: ListingPhotoVerticalSchema,
    mediaId: z.uuid()
});

/** The persisted moderation decision. */
export const ListingPhotoModerationResultSchema = z.object({
    id: z.uuid(),
    listingId: z.uuid(),
    vertical: ListingPhotoVerticalSchema,
    moderationState: PhotoDecision,
    reviewedById: z.uuid(),
    reviewedAt: z.iso.datetime(),
    rejectionReason: z.string().nullable()
});
