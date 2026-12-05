import type { z } from 'zod';
import { IntegrationListingDataSchema } from './listing-created.data.schema.js';

/** `data` of `listing.status_changed`: the contract status moved from `previousStatus`. */
export const ListingStatusChangedDataSchema = IntegrationListingDataSchema;

/** `data` of `listing.status_changed`. */
export type ListingStatusChangedData = z.infer<typeof ListingStatusChangedDataSchema>;
