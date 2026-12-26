import {
    EventLocationListItemSchema as BaseEventLocationListItemSchema,
    CityDestinationRefSchema,
    LifecycleStatusEnumSchema
} from '@repo/schemas';
import { z } from 'zod';

/**
 * Admin Event Location Schemas
 *
 * All fields available from base EventLocationSchema:
 * - Location details: floor, apartment
 * - City: cityDestination, projected from the destination
 * - Coordinates: coordinates.lat, coordinates.long
 * - Lifecycle: lifecycleState from base schema
 *
 * Extends base schema with admin-only status fields (BUG-005)
 */
export const EventLocationListItemSchema = BaseEventLocationListItemSchema.extend({
    cityDestination: CityDestinationRefSchema.nullish(),
    lifecycleState: LifecycleStatusEnumSchema.optional(),
    /** Set on a deleted row, which the list only brings with `includeDeleted` (HOS-3818). */
    deletedAt: z.coerce.date().nullish()
});

export const EventLocationListItemClientSchema = EventLocationListItemSchema;

/**
 * Type for event location list items
 */
export type EventLocation = z.infer<typeof EventLocationListItemSchema>;
