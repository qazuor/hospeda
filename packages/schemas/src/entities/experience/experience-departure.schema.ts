import { z } from 'zod';
import { ExperienceIdSchema } from './experience.schema.js';

/** States shared by storage and the owner editor. */
export const EXPERIENCE_DEPARTURE_STATUSES = ['SCHEDULED', 'FULL', 'CANCELLED'] as const;

/** Nested route parameters. */
export const ExperienceDepartureParentSchema = z.object({ experienceId: ExperienceIdSchema });
/** Nested route parameters including the departure. */
export const ExperienceDepartureParamsSchema = ExperienceDepartureParentSchema.extend({
    departureId: z.uuid()
});

/** Only these fields may be supplied when creating an outing. */
export const ExperienceDepartureCreateSchema = z.strictObject({
    startsAt: z.iso.datetime({ offset: true }),
    capacity: z.int32().positive().nullable().optional(),
    status: z.enum(EXPERIENCE_DEPARTURE_STATUSES).optional(),
    notes: z.string().trim().max(300).nullable().optional()
});
/** Partial edit; the parent and audit fields cannot be replaced. */
export const ExperienceDeparturePatchSchema = ExperienceDepartureCreateSchema.partial().refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    'At least one field is required'
);
/** Owner-facing outing, without audit fields. */
export const ExperienceDepartureSchema = ExperienceDepartureCreateSchema.required().extend({
    id: z.uuid()
});
/** Public projection; owner notes stay private. */
export const PublicExperienceDepartureSchema = ExperienceDepartureSchema.omit({
    notes: true
}).extend({
    status: z.enum(['SCHEDULED', 'FULL'])
});
/** Public collection. */
export const PublicExperienceDeparturesSchema = z.object({
    items: z.array(PublicExperienceDepartureSchema)
});
/** Owner collection and effective quota. Null limit means unlimited. */
export const OwnerExperienceDeparturesSchema = z.object({
    items: z.array(ExperienceDepartureSchema),
    enabled: z.boolean(),
    count: z.int().nonnegative(),
    limit: z.int().nonnegative().nullable()
});
/** Acknowledgement of soft deletion. */
export const ExperienceDepartureDeleteSchema = z.object({ deleted: z.literal(true) });
/** Create form payload. */
export type ExperienceDepartureCreate = z.infer<typeof ExperienceDepartureCreateSchema>;
/** Patch form payload. */
export type ExperienceDeparturePatch = z.infer<typeof ExperienceDeparturePatchSchema>;
/** Owner list payload. */
export type OwnerExperienceDepartures = z.infer<typeof OwnerExperienceDeparturesSchema>;
/** Public list payload. */
export type PublicExperienceDepartures = z.infer<typeof PublicExperienceDeparturesSchema>;
