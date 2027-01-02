import { z } from 'zod';
import {
    VENUE_RESERVATION_NAME_MAX,
    VENUE_RESERVATION_NOTE_MAX,
    VENUE_RESERVATION_PARTY_SIZE_MAX,
    VENUE_RESERVATION_PARTY_SIZE_MIN
} from '../venue-reservation/venue-reservation.constants.js';
import { normalizeVenueReservationPhone } from '../venue-reservation/venue-reservation.phone.js';

/** States of a departure reservation (HOS-1040). The last four are terminal. */
export const EXPERIENCE_RESERVATION_STATUSES = [
    'REQUESTED',
    'CONFIRMED',
    'REJECTED',
    'EXPIRED',
    'CANCELLED_BY_GUEST',
    'CANCELLED_BY_OWNER'
] as const;

/** One {@link EXPERIENCE_RESERVATION_STATUSES} value. */
export type ExperienceReservationStatus = (typeof EXPERIENCE_RESERVATION_STATUSES)[number];

/**
 * Stable reasons of the departure reservation refusals. Those shared with venue
 * reservations keep the same value, so clients and the transport read one set.
 */
export const EXPERIENCE_RESERVATION_REASONS = {
    NO_AVAILABILITY: 'NO_AVAILABILITY',
    RESERVATIONS_DISABLED: 'RESERVATIONS_DISABLED',
    DUPLICATE_REQUEST: 'DUPLICATE_REQUEST',
    PENDING_LIMIT_REACHED: 'PENDING_LIMIT_REACHED',
    INVALID_TRANSITION: 'INVALID_TRANSITION',
    TOO_LATE_TO_CANCEL: 'TOO_LATE_TO_CANCEL',
    OUTSIDE_BOOKING_WINDOW: 'OUTSIDE_BOOKING_WINDOW',
    CAPACITY_BELOW_CONFIRMED: 'CAPACITY_BELOW_CONFIRMED',
    HAS_ACTIVE_RESERVATIONS: 'HAS_ACTIVE_RESERVATIONS',
    HAS_CONFIRMED_RESERVATIONS: 'HAS_CONFIRMED_RESERVATIONS',
    DEPARTURE_STARTED: 'DEPARTURE_STARTED'
} as const;

/** A stable departure reservation refusal reason. */
export type ExperienceReservationReason =
    (typeof EXPERIENCE_RESERVATION_REASONS)[keyof typeof EXPERIENCE_RESERVATION_REASONS];

const PhoneSchema = z.string().transform((input, ctx) => {
    const phone = normalizeVenueReservationPhone({ input });
    if (phone === null) {
        ctx.addIssue({ code: 'custom', message: 'zodError.experience.reservation.phone.invalid' });
        return z.NEVER;
    }
    return phone;
});

const DecisionNoteSchema = z.string().trim().max(VENUE_RESERVATION_NOTE_MAX);

/** Body of a traveller's request for seats. */
export const ExperienceReservationRequestSchema = z.strictObject({
    departureId: z.uuid(),
    partySize: z.int().min(VENUE_RESERVATION_PARTY_SIZE_MIN).max(VENUE_RESERVATION_PARTY_SIZE_MAX),
    contactName: z.string().trim().min(1).max(VENUE_RESERVATION_NAME_MAX).optional(),
    contactPhone: PhoneSchema,
    note: z.string().trim().max(VENUE_RESERVATION_NOTE_MAX).nullable().optional()
});
/** Optional reason of a rejection or of a cancellation by the owner. */
export const ExperienceReservationDecisionSchema = z.strictObject({
    note: DecisionNoteSchema.optional()
});

const ReservationCoreSchema = z.object({
    id: z.uuid(),
    departureId: z.uuid(),
    shortCode: z.string(),
    status: z.enum(EXPERIENCE_RESERVATION_STATUSES),
    partySize: z.int().positive(),
    startsAt: z.iso.datetime(),
    requestedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    decisionNote: z.string().nullable()
});
/** The traveller's own reservation. */
export const ExperienceReservationGuestSchema = ReservationCoreSchema.extend({
    experience: z.object({ id: z.uuid(), name: z.string(), slug: z.string() }),
    canCancel: z.boolean()
});
/** What the owner sees. Never the traveller's email. */
export const ExperienceReservationOwnerSchema = ReservationCoreSchema.extend({
    contactName: z.string().nullable(),
    contactPhone: z.string().nullable(),
    /** `contactPhone` grouped for reading. Build `tel:` links from `contactPhone`. */
    contactPhoneDisplay: z.string().nullable(),
    note: z.string().nullable()
});
/** One traveller reservation. */
export const ExperienceReservationGuestOutputSchema = z.object({
    reservation: ExperienceReservationGuestSchema
});
/** The traveller's list. */
export const ExperienceReservationGuestListSchema = z.object({
    items: z.array(ExperienceReservationGuestSchema)
});
/** One reservation, owner side. */
export const ExperienceReservationOwnerOutputSchema = z.object({
    reservation: ExperienceReservationOwnerSchema
});
/** The owner's list for one experience, pending first. */
export const ExperienceReservationOwnerListSchema = z.object({
    items: z.array(ExperienceReservationOwnerSchema)
});

/** Request payload. */
export type ExperienceReservationRequest = z.infer<typeof ExperienceReservationRequestSchema>;
/** Traveller view. */
export type ExperienceReservationGuest = z.infer<typeof ExperienceReservationGuestSchema>;
/** Owner view. */
export type ExperienceReservationOwner = z.infer<typeof ExperienceReservationOwnerSchema>;

/** What staff sees of a reservation: no phone, no note (HOS-1040 OQ-8). */
export const AdminExperienceReservationSchema = ExperienceReservationOwnerSchema.omit({
    contactPhone: true,
    contactPhoneDisplay: true,
    note: true
});
/** Filters of the staff reservation list. */
export const AdminExperienceReservationFiltersSchema = z.object({
    departureId: z.uuid().optional(),
    status: z.enum(EXPERIENCE_RESERVATION_STATUSES).optional()
});
/** Staff view. */
export type AdminExperienceReservation = z.infer<typeof AdminExperienceReservationSchema>;
