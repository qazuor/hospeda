import type { z } from 'zod';
import { IntegrationListingDataSchema } from './listing-created.data.schema.js';

/** `data` of `listing.updated`: name, city, contact or slug changed. */
export const ListingUpdatedDataSchema = IntegrationListingDataSchema;

/** `data` of `listing.updated`. */
export type ListingUpdatedData = z.infer<typeof ListingUpdatedDataSchema>;
