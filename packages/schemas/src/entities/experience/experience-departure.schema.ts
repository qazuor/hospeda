import { getLocalDateString } from '@repo/utils';
import { z } from 'zod';
import { VENUE_RESERVATION_NOTE_MAX } from '../venue-reservation/venue-reservation.constants.js';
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
/** Body of «repeat weekly until»: the last day, inclusive, on the Argentina calendar. */
export const ExperienceDepartureRepeatSchema = z.strictObject({
    until: z.iso.date()
});
/** Outcome of a weekly repetition. */
export const ExperienceDepartureRepeatResultSchema = z.object({
    created: z.int().nonnegative(),
    skippedByLimit: z.int().nonnegative(),
    skippedDuplicate: z.int().nonnegative()
});

/** Public projection; owner notes stay private. */
export const PublicExperienceDepartureSchema = ExperienceDepartureSchema.omit({
    notes: true,
    guideId: true
}).extend({
    guide: PublicExperienceGuideSchema.nullable(),
    status: z.enum(['SCHEDULED', 'FULL']),
    /** A traveller may request seats on it right now. */
    bookable: z.boolean(),
    /** Free seats; `null` when the departure declares no capacity. */
    remaining: z.int().nonnegative().nullable()
});
/** Public collection. */
export const PublicExperienceDeparturesSchema = z.object({
    items: z.array(PublicExperienceDepartureSchema)
});
/** Owner collection and effective quota. Null limit means unlimited. */
export const OwnerExperienceDeparturesSchema = z.object({
    items: z.array(
        ExperienceDepartureSchema.extend({
            /** Seats of confirmed reservations. */
            confirmed: z.int().nonnegative(),
            /** Requests waiting for an answer. */
            pending: z.int().nonnegative()
        })
    ),
    enabled: z.boolean(),
    count: z.int().nonnegative(),
    limit: z.int().nonnegative().nullable()
});
/** Acknowledgement of soft deletion. */
export const ExperienceDepartureDeleteSchema = z.object({ deleted: z.literal(true) });
/** Repeat request payload. */
export type ExperienceDepartureRepeat = z.infer<typeof ExperienceDepartureRepeatSchema>;
/** Repeat outcome payload. */
export type ExperienceDepartureRepeatResult = z.infer<typeof ExperienceDepartureRepeatResultSchema>;
/** Create form payload. */
export type ExperienceDepartureCreate = z.infer<typeof ExperienceDepartureCreateSchema>;
/** Patch form payload. */
export type ExperienceDeparturePatch = z.infer<typeof ExperienceDeparturePatchSchema>;
/** Owner list payload. */
export type OwnerExperienceDepartures = z.infer<typeof OwnerExperienceDeparturesSchema>;
/** Public list payload. */
export type PublicExperienceDepartures = z.infer<typeof PublicExperienceDeparturesSchema>;

/** Staff view of the departures of an experience (HOS-1040): cancelled and past ones included. */
export const AdminExperienceDeparturesSchema = z.object({
    items: z.array(
        ExperienceDepartureSchema.extend({
            guideName: z.string().nullable(),
            confirmed: z.int().nonnegative(),
            pending: z.int().nonnegative()
        })
    )
});
/** Body of a staff cancellation: the reason reaches the traveller and the owner. */
export const AdminExperienceDepartureCancelSchema = z.strictObject({
    reason: z.string().trim().min(1).max(VENUE_RESERVATION_NOTE_MAX)
});
/** Outcome of a staff cancellation. */
export const AdminExperienceDepartureCancelResultSchema = z.object({
    cancelledReservations: z.int().nonnegative()
});
/** Staff departure list. */
export type AdminExperienceDepartures = z.infer<typeof AdminExperienceDeparturesSchema>;
