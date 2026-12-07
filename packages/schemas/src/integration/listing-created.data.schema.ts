import { z } from 'zod';
import {
    IntegrationIdSchema,
    IntegrationListingStatusSchema,
    IntegrationListingVerticalSchema
} from './integration-common.schema.js';

/**
 * `data` of the listing events (contract v1, event 2). `listing.created`,
 * `listing.updated` and `listing.status_changed` carry the same shape; a partner
 * is mapped to a listing as in spec section 8.6.
 */
export const IntegrationListingDataSchema = z
    .object({
        listingId: IntegrationIdSchema,
        vertical: IntegrationListingVerticalSchema,
        ownerUserId: IntegrationIdSchema,
        name: z.string().min(1),
        slug: z.string().min(1),
        publicUrl: z.string().url().nullable(),
        city: z.string().nullable(),
        destinationName: z.string().nullable(),
        email: z.string().nullable(),
        phone: z.string().nullable(),
        whatsapp: z.string().nullable(),
        status: IntegrationListingStatusSchema,
        previousStatus: IntegrationListingStatusSchema.nullable()
    })
    .strict();

/** `data` of `listing.created`. */
export const ListingCreatedDataSchema = IntegrationListingDataSchema;

/** `data` of `listing.created`. */
export type ListingCreatedData = z.infer<typeof ListingCreatedDataSchema>;
