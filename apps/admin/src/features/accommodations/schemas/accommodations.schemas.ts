import {
    AccommodationAdminSchema,
    AccommodationSchema,
    AccommodationListItemSchema as BaseAccommodationListItemSchema,
    CityDestinationRefSchema,
    createAverageRatingField,
    PublicationStatusEnumSchema
} from '@repo/schemas';
import type { z } from 'zod';
import { DestinationExtensionSchema, OwnerExtensionSchema } from '@/shared/schemas';

// Re-export base schema from @repo/schemas
export { AccommodationSchema };

/**
 * Extended accommodation list item schema for admin compatibility
 *
 * Extensions:
 * - destination: Uses DestinationExtensionSchema for consistency
 * - owner: Uses OwnerExtensionSchema for consistency
 * - publicationStatus: the listing's state, admin-only (BUG-005; replaces the
 *   old lifecycle/visibility/moderation trio since HOS-1641)
 */
export const AccommodationListItemSchema = BaseAccommodationListItemSchema.extend(
    DestinationExtensionSchema.shape
)
    .extend(OwnerExtensionSchema.shape)
    .extend({
        // Proper averageRating field handling for database numeric values
        averageRating: createAverageRatingField({ optional: true }),
        // Admin status fields not included in public list schema
        publicationStatus: PublicationStatusEnumSchema.optional(),
        // Admin-verified flag (SPEC-291) — not in the public list-item pick.
        isVerified: AccommodationSchema.shape.isVerified.optional(),
        // The admin list API exposes the linked destination as the SPEC-095
        // `cityDestination` projection (not a `destination` relation), so the
        // schema must keep it to survive response validation.
        cityDestination: CityDestinationRefSchema.nullable().optional(),
        // HOS-55: absent in a common listing, which the list shows as `SINGLE`.
        family: AccommodationAdminSchema.shape.family.default('SINGLE'),
        unitNoun: AccommodationAdminSchema.shape.unitNoun,
        unitCount: AccommodationAdminSchema.shape.unitCount
    });

/**
 * Type for accommodation list items with admin extensions
 */
export type Accommodation = z.infer<typeof AccommodationListItemSchema>;
