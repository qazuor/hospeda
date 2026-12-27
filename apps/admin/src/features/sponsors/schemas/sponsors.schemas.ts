import { PostSponsorAdminSchema } from '@repo/schemas';
import { z } from 'zod';

/**
 * Admin Sponsor Schemas
 *
 * Creates a list item schema from the base PostSponsorSchema
 *
 * Contact info access:
 * - Email: sponsor.contactInfo?.personalEmail or sponsor.contactInfo?.workEmail
 * - Phone: sponsor.contactInfo?.mobilePhone, sponsor.contactInfo?.homePhone, sponsor.contactInfo?.workPhone
 * - Website: sponsor.contactInfo?.website
 *
 * Extends the picked fields with the soft-delete marker (HOS-3810): the list only
 * brings deleted rows with `includeDeleted`, and Zod silently drops keys the schema
 * does not declare, so `deletedAt` must be declared here.
 */
export const SponsorListItemSchema = PostSponsorAdminSchema.pick({
    id: true,
    name: true,
    type: true,
    description: true,
    contactInfo: true,
    lifecycleState: true,
    createdAt: true,
    updatedAt: true
}).extend({
    /** Set on a deleted row, which the list only brings with `includeDeleted` (HOS-3810). */
    deletedAt: z.coerce.date().nullish()
});

export const SponsorListItemClientSchema = SponsorListItemSchema;

/**
 * Type for sponsor list items
 */
export type Sponsor = z.infer<typeof SponsorListItemSchema>;
