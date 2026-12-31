import type { AccommodationUpdateInput } from '@repo/schemas';
import {
    AccommodationAdminSchema,
    AccommodationCreateInputSchema,
    AccommodationSchema,
    AccommodationUpdateInputSchema
} from '@repo/schemas';
import type { z } from 'zod';
import { ClientStateExtensionSchema } from '@/shared/schemas';

/**
 * Accommodation schemas for admin client-side usage
 * Uses shared ClientStateExtensionSchema for consistent client state management
 */

export const AccommodationClientSchema = AccommodationSchema.extend(
    ClientStateExtensionSchema.shape
).extend(
    // HOS-55: what the admin detail says about the units of a complex or hotel.
    AccommodationAdminSchema.pick({
        family: true,
        unitNoun: true,
        unitCount: true,
        hasReadyUnit: true
    }).shape
);

export const AccommodationEditSchema = AccommodationUpdateInputSchema.extend({
    slug: AccommodationCreateInputSchema.shape.slug
});

export const AccommodationViewSchema = AccommodationClientSchema;

export type AccommodationClient = z.infer<typeof AccommodationClientSchema>;

export type AccommodationEdit = AccommodationUpdateInput & {
    slug?: string;
};

export type AccommodationView = AccommodationClient;
export type AccommodationCore = AccommodationClient;
