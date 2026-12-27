import { getLocalDateString } from '@repo/utils';
import { z } from 'zod';
import { ExperienceIdSchema } from './experience.schema.js';
import { PublicExperienceGuideSchema } from './experience-guide.schema.js';

/** States shared by storage and the owner editor. */
export const EXPERIENCE_DEPARTURE_STATUSES = ['SCHEDULED', 'FULL', 'CANCELLED'] as const;

/** Nested route parameters. */
export const ExperienceDepartureParentSchema = z.object({ experienceId: ExperienceIdSchema });
/** Nested route parameters including the departure. */
export const ExperienceDepartureParamsSchema = ExperienceDepartureParentSchema.extend({
    departureId: z.uuid()
});

/** Fields of an outing, with no rule about when it starts (stored rows may be past). */
const ExperienceDepartureFieldsSchema = z.strictObject({
    startsAt: z.iso.datetime({ offset: true }),
    capacity: z.int32().positive().nullable().optional(),
    status: z.enum(EXPERIENCE_DEPARTURE_STATUSES).optional(),
    notes: z.string().trim().max(300).nullable().optional(),
    /** A guide of the owner's own team, or none. */
    guideId: z.uuid().nullable().optional()
});

/**
 * Whether an instant falls on a day before today, both read on the market
 * calendar (America/Argentina/Buenos_Aires). A departure earlier today is still
 * accepted; yesterday and before are not.
 */
const startsOnOrAfterToday = (startsAt: string): boolean =>
    // An unparseable value is `.datetime()`'s to report; formatting it would throw a RangeError (a 500).
    Number.isNaN(Date.parse(startsAt)) ||
    getLocalDateString({ instant: new Date(startsAt) }) >=
        getLocalDateString({ instant: new Date() });

/**
 * Only these fields may be supplied when creating an outing. A new outing cannot
 * start on a day that already passed (HOS-3195); the rule lives on the create
 * body only, because an owner list and a patch re-send stored past outings.
 */
export const ExperienceDepartureCreateSchema = ExperienceDepartureFieldsSchema.extend({
    startsAt: z.iso
        .datetime({ offset: true })
        .refine(startsOnOrAfterToday, { message: 'zodError.experience.departure.startsAt.past' })
});
/** Partial edit; the parent and audit fields cannot be replaced. */
export const ExperienceDeparturePatchSchema = ExperienceDepartureFieldsSchema.partial().refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    'At least one field is required'
);
/** Owner-facing outing, without audit fields. */
export const ExperienceDepartureSchema = ExperienceDepartureFieldsSchema.required().extend({
    id: z.uuid()
});
/** Public projection; owner notes stay private. */
export const PublicExperienceDepartureSchema = ExperienceDepartureSchema.omit({
    notes: true,
    guideId: true
}).extend({
    guide: PublicExperienceGuideSchema.nullable(),
    status: z.enum(['SCHEDULED', 'FULL']),
    /** Free seats; `null` when the departure declares no capacity. */
    remaining: z.int().nonnegative().nullable()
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
