import { EventOrganizerListItemSchema as BaseEventOrganizerListItemSchema } from '@repo/schemas';
import { z } from 'zod';

/**
 * Admin Event Organizer Schemas
 *
 * All fields available from base EventOrganizerSchema:
 * - Social networks: eventOrganizer.socialNetworks.facebook, etc.
 * - Contact fields, lifecycle fields, admin fields from base schema
 *
 * Note: socialNetworks uses "linkedIn" (not "linkedin")
 *
 * Extends the base list item with the soft-delete marker (HOS-3810): the list only
 * brings deleted rows with `includeDeleted`, and Zod silently drops keys the schema
 * does not declare, so `deletedAt` must be declared here.
 */
export const EventOrganizerListItemSchema = BaseEventOrganizerListItemSchema.extend({
    /** Set on a deleted row, which the list only brings with `includeDeleted` (HOS-3810). */
    deletedAt: z.coerce.date().nullish()
});

export const EventOrganizerListItemClientSchema = EventOrganizerListItemSchema;

/**
 * Type for event organizer list items
 */
export type EventOrganizer = z.infer<typeof EventOrganizerListItemSchema>;
