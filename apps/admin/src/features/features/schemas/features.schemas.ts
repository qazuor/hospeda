/**
 * Admin Feature Schemas
 *
 * Base fields available from FeatureSchema:
 * - Lifecycle: feature.lifecycleState
 *
 * Admin Extensions:
 * - accommodationCount: Admin-specific count for management dashboard
 */

import { FeatureListItemSchema as BaseFeatureListItemSchema } from '@repo/schemas';
import { z } from 'zod';

/**
 * Admin Feature List Item Schema - Only admin-specific extensions
 */
export const FeatureListItemSchema = BaseFeatureListItemSchema.extend({
    // Admin-specific count for management UI
    accommodationCount: z.number().optional(),
    /** Set on a deleted row, which the list only brings with `includeDeleted` (HOS-3812). */
    deletedAt: z.coerce.date().nullish()
});

/**
 * Type for feature list items with admin extensions
 */
export type Feature = z.infer<typeof FeatureListItemSchema>;
