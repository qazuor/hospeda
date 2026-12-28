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
    listing: z.object({ id: z.string().uuid(), name: z.string(), slug: z.string() }),
    owner: PhotoQueuePersonSchema
});

/** Inferred query type of the photo approval queue. */
export type AdminPendingListingPhotoQuery = z.infer<typeof AdminPendingListingPhotoQuerySchema>;
/** Inferred item type of the photo approval queue. */
export type AdminPendingListingPhoto = z.infer<typeof AdminPendingListingPhotoSchema>;
