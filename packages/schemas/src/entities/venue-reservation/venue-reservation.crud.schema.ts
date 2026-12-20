import { z } from 'zod';
import { VenueReservationKindEnumSchema } from '../../enums/venue-reservation-kind.schema.js';
import { VenueReservationStatusEnumSchema } from '../../enums/venue-reservation-status.schema.js';
import {
    VENUE_RESERVATION_NAME_MAX,
    VENUE_RESERVATION_NOTE_MAX,
    VENUE_RESERVATION_PHONE_MAX
} from './venue-reservation.constants.js';
import { normalizeVenueReservationPhone } from './venue-reservation.phone.js';
import {
    VenueReservationDateSchema,
    VenueReservationPartySizeSchema,
    VenueReservationTimeSchema,
    VenueReservationTotalCapacitySchema
} from './venue-reservation.schema.js';

/**
 * @file venue-reservation.crud.schema.ts
 * @description Write and query shapes of venue reservations (HOS-2275).
 * Every HTTP body is `.strict()`: an injected key (`status`, `userId`,
 * `expiresAt`...) is rejected, never silently stripped.
 */

/**
 * A phone as typed, normalised to E.164. Rejects what cannot be normalised
 * (no country code, wrong length, letters).
 */
export const VenueReservationPhoneSchema = z
    .string({ message: 'zodError.venueReservation.phone.invalid' })
    .max(VENUE_RESERVATION_PHONE_MAX * 2, { message: 'zodError.venueReservation.phone.invalid' })
    .transform((value, ctx) => {
        const normalized = normalizeVenueReservationPhone({ input: value });
        if (normalized === null) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'zodError.venueReservation.phone.invalid'
            });
            return z.NEVER;
        }
        return normalized;
    });

/** A free note of the guest or of a decision. `''` means no note. */
const NoteSchema = z
    .string()
    .trim()
    .max(VENUE_RESERVATION_NOTE_MAX, { message: 'zodError.venueReservation.note.max' })
    .transform((value) => (value === '' ? undefined : value));

/**
 * Body of `POST /protected/venue-reservations`: what a guest asks for.
 *
 * `contactName` is optional: the route falls back to the account's display
 * name. The email never travels here: it is the account's and the venue never
 * sees it.
 */
export const VenueReservationRequestBodySchema = z
    .object({
        venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
        kind: VenueReservationKindEnumSchema,
        date: VenueReservationDateSchema,
        time: VenueReservationTimeSchema,
        partySize: VenueReservationPartySizeSchema,
        phone: VenueReservationPhoneSchema,
        contactName: z
            .string()
            .trim()
            .min(1, { message: 'zodError.venueReservation.contactName.invalid' })
            .max(VENUE_RESERVATION_NAME_MAX, {
                message: 'zodError.venueReservation.contactName.invalid'
            })
            .optional(),
        note: NoteSchema.optional()
    })
    .strict();

/** Inferred type of {@link VenueReservationRequestBodySchema} (after parsing). */
export type VenueReservationRequestBody = z.infer<typeof VenueReservationRequestBodySchema>;

/** Body of accept, reject and cancel: an optional note. */
export const VenueReservationDecisionBodySchema = z
    .object({ note: NoteSchema.optional() })
    .strict();

/** Inferred type of {@link VenueReservationDecisionBodySchema}. */
export type VenueReservationDecisionBody = z.infer<typeof VenueReservationDecisionBodySchema>;

/** Body of `PUT /protected/venues/:id/reservation-settings`. */
export const VenueReservationSettingsBodySchema = z
    .object({
        totalCapacity: VenueReservationTotalCapacitySchema,
        isEnabled: z
            .boolean({ message: 'zodError.venueReservation.isEnabled.invalid' })
            .default(true)
    })
    .strict();

/** Inferred type of {@link VenueReservationSettingsBodySchema}. */
export type VenueReservationSettingsBody = z.infer<typeof VenueReservationSettingsBodySchema>;

/** Query of `GET /public/venues/:id/reservation-availability`. */
export const VenueReservationAvailabilityQuerySchema = z.object({
    date: VenueReservationDateSchema,
    partySize: z.coerce.number().pipe(VenueReservationPartySizeSchema)
});

/** Inferred type of {@link VenueReservationAvailabilityQuerySchema}. */
export type VenueReservationAvailabilityQuery = z.infer<
    typeof VenueReservationAvailabilityQuerySchema
>;

/** Query of the venue's panel: one service day, optionally one status. */
export const VenueReservationListQuerySchema = z.object({
    date: VenueReservationDateSchema,
    status: VenueReservationStatusEnumSchema.optional()
});

/** Inferred type of {@link VenueReservationListQuerySchema}. */
export type VenueReservationListQuery = z.infer<typeof VenueReservationListQuerySchema>;
