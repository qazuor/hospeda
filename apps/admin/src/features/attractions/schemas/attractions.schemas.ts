import {
    AttractionWithDestinationCountSchema as BaseAttractionListItemSchema,
    LifecycleStatusEnumSchema,
    ModerationStatusEnumSchema,
    VisibilityEnumSchema
} from '@repo/schemas';
import { z } from 'zod';

/**
 * Admin Attraction Schemas
 *
 * Extends base schema with admin-only status fields (BUG-005)
 */
export const AttractionListItemSchema = BaseAttractionListItemSchema.extend({
    visibility: VisibilityEnumSchema.optional(),
    lifecycleState: LifecycleStatusEnumSchema.optional(),
    moderationState: ModerationStatusEnumSchema.optional(),
    /** Set on a deleted row, which the list only brings with `includeDeleted` (HOS-3813). */
    deletedAt: z.coerce.date().nullish()
});

/**
 * Type for attraction list items
 */
export type Attraction = z.infer<typeof AttractionListItemSchema>;
