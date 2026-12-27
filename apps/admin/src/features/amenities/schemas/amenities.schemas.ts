import {
    AmenityWithAccommodationCountSchema as BaseAmenityListItemSchema,
    LifecycleStatusEnumSchema,
    ModerationStatusEnumSchema,
    VisibilityEnumSchema
} from '@repo/schemas';
import { z } from 'zod';

/**
 * Schema for amenity list items in admin
 * Extends base schema with admin-only status fields (BUG-005) and the soft-delete
 * marker (HOS-3812): the list only brings deleted rows with `includeDeleted`, and Zod
 * silently drops keys the schema does not declare.
 */
export const AmenityListItemSchema = BaseAmenityListItemSchema.extend({
    visibility: VisibilityEnumSchema.optional(),
    lifecycleState: LifecycleStatusEnumSchema.optional(),
    moderationState: ModerationStatusEnumSchema.optional(),
    /** Set on a deleted row, which the list only brings with `includeDeleted` (HOS-3812). */
    deletedAt: z.coerce.date().nullish()
});

export type Amenity = z.infer<typeof AmenityListItemSchema>;
