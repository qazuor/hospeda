import { z } from 'zod';
import { VenueReservationKindEnumSchema } from '../../enums/venue-reservation-kind.schema.js';
import { VenueReservationStatusEnumSchema } from '../../enums/venue-reservation-status.schema.js';
import {
    VenueReservationDateSchema,
    VenueReservationPartySizeSchema,
    VenueReservationSettingSchema,
    VenueReservationTimeSchema
} from './venue-reservation.schema.js';

/**
 * @file venue-reservation.access.schema.ts
 * @description What each reader gets to see of a reservation (HOS-2275).
 *
 * There is NO public tier: the only public read is the availability answer,
 * which is `{ date, available }` and nothing else (AC-15).
 *
 * Neither view carries the guest's EMAIL or the account id: the venue never
 * learns who the account is, only what the guest typed for the booking
 * (AC-17). The `*ById` audit columns stay out too.
 */

/** The venue's own configuration, as its owner reads it. */
export const VenueReservationSettingOwnerSchema = VenueReservationSettingSchema.pick({
    venueId: true,
    totalCapacity: true,
    isEnabled: true
});

/** Inferred type of {@link VenueReservationSettingOwnerSchema}. */
export type VenueReservationSettingOwner = z.infer<typeof VenueReservationSettingOwnerSchema>;

/** Fields both views share. */
const ViewBase = {
    id: z.string().uuid(),
    venueId: z.string().uuid(),
    kind: VenueReservationKindEnumSchema,
    reservationDate: VenueReservationDateSchema,
    reservationTime: VenueReservationTimeSchema,
    partySize: VenueReservationPartySizeSchema,
    status: VenueReservationStatusEnumSchema,
    shortCode: z.string(),
    requestedAt: z.coerce.date(),
    expiresAt: z.coerce.date(),
    decidedAt: z.coerce.date().nullable(),
    decisionNote: z.string().nullable(),
    cancelledAt: z.coerce.date().nullable()
} as const;

/**
 * A reservation as the VENUE's panel reads it: the data the guest typed, the
 * short code and the internal no-show counter of that guest at this venue.
 * Never the email, never the account id.
 */
export const VenueReservationOwnerViewSchema = z.object({
    ...ViewBase,
    contactName: z.string().nullable(),
    contactPhone: z.string().nullable(),
    note: z.string().nullable(),
    checkedInAt: z.coerce.date().nullable(),
    /** NO_SHOW reservations of this guest at THIS venue (not anonymized). */
    noShowCount: z.number().int().min(0)
});

/** Inferred type of {@link VenueReservationOwnerViewSchema}. */
export type VenueReservationOwnerView = z.infer<typeof VenueReservationOwnerViewSchema>;

/**
 * A reservation as its GUEST reads it (Mi cuenta): own data plus the venue's
 * name and slug. No counters of any kind.
 */
export const VenueReservationGuestViewSchema = z.object({
    ...ViewBase,
    contactName: z.string().nullable(),
    contactPhone: z.string().nullable(),
    note: z.string().nullable(),
    venueName: z.string().nullable(),
    venueSlug: z.string().nullable()
});

/** Inferred type of {@link VenueReservationGuestViewSchema}. */
export type VenueReservationGuestView = z.infer<typeof VenueReservationGuestViewSchema>;

/**
 * The public availability answer (AC-15): does that party fit that night.
 * It carries no headcount and no capacity.
 */
export const VenueReservationAvailabilitySchema = z
    .object({
        date: VenueReservationDateSchema,
        available: z.boolean()
    })
    .strict();

/** Inferred type of {@link VenueReservationAvailabilitySchema}. */
export type VenueReservationAvailability = z.infer<typeof VenueReservationAvailabilitySchema>;

/**
 * `GET|PUT /protected/venues/:id/reservation-settings` answer. `settings` is
 * `null` while the venue has never configured reservations.
 */
export const VenueReservationSettingsOutputSchema = z.object({
    settings: VenueReservationSettingOwnerSchema.nullable()
});

/** Inferred type of {@link VenueReservationSettingsOutputSchema}. */
export type VenueReservationSettingsOutput = z.infer<typeof VenueReservationSettingsOutputSchema>;

/** `GET /protected/venues/:id/reservations` answer: one service day of the panel. */
export const VenueReservationDayListOutputSchema = z.object({
    date: VenueReservationDateSchema,
    pendingCount: z.number().int().min(0),
    items: z.array(VenueReservationOwnerViewSchema)
});

/** Inferred type of {@link VenueReservationDayListOutputSchema}. */
export type VenueReservationDayListOutput = z.infer<typeof VenueReservationDayListOutputSchema>;

/** Answer of every owner transition: the reservation as the panel reads it. */
export const VenueReservationOwnerOutputSchema = z.object({
    reservation: VenueReservationOwnerViewSchema
});

/** Inferred type of {@link VenueReservationOwnerOutputSchema}. */
export type VenueReservationOwnerOutput = z.infer<typeof VenueReservationOwnerOutputSchema>;

/** Answer of the guest's request and cancel: the reservation as the guest reads it. */
export const VenueReservationGuestOutputSchema = z.object({
    reservation: VenueReservationGuestViewSchema
});

/** Inferred type of {@link VenueReservationGuestOutputSchema}. */
export type VenueReservationGuestOutput = z.infer<typeof VenueReservationGuestOutputSchema>;

/** `GET /protected/me/venue-reservations` answer. */
export const VenueReservationGuestListOutputSchema = z.object({
    items: z.array(VenueReservationGuestViewSchema)
});

/** Inferred type of {@link VenueReservationGuestListOutputSchema}. */
export type VenueReservationGuestListOutput = z.infer<typeof VenueReservationGuestListOutputSchema>;
