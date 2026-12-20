import { z } from 'zod';
import { VenueReservationKindEnumSchema } from '../../enums/venue-reservation-kind.schema.js';
import { VenueReservationStatusEnumSchema } from '../../enums/venue-reservation-status.schema.js';
import {
    VENUE_RESERVATION_GROUP_NAME_MAX,
    VENUE_RESERVATION_GROUP_NAME_MIN,
    VENUE_RESERVATION_NAME_MAX,
    VENUE_RESERVATION_NOTE_MAX,
    VENUE_RESERVATION_PHONE_MAX,
    VENUE_RESERVATION_URL_PATTERN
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
 * The name of a group reservation (HOS-2277): 3..80 characters once trimmed, no
 * link in it. It is shown to other people (invitees, the venue), so a URL is the
 * one thing it must never carry.
 */
export const VenueReservationGroupNameSchema = z
    .string({ message: 'zodError.venueReservation.groupName.invalid' })
    .trim()
    .min(VENUE_RESERVATION_GROUP_NAME_MIN, {
        message: 'zodError.venueReservation.groupName.invalid'
    })
    .max(VENUE_RESERVATION_GROUP_NAME_MAX, {
        message: 'zodError.venueReservation.groupName.invalid'
    })
    .refine((value) => !VENUE_RESERVATION_URL_PATTERN.test(value), {
        message: 'zodError.venueReservation.groupName.noUrl'
    });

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
        note: NoteSchema.optional(),
        /** HOS-2277: present when the booking is a named group. */
        groupName: VenueReservationGroupNameSchema.optional(),
        /** HOS-2278: an optional notice to the venue that it is a birthday. */
        isBirthday: z
            .boolean({ message: 'zodError.venueReservation.isBirthday.invalid' })
            .optional()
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
            .default(true),
        /** HOS-2277: accept named groups. `true` needs the owner's group key (service). */
        allowsGroups: z
            .boolean({ message: 'zodError.venueReservation.allowsGroups.invalid' })
            .optional()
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
