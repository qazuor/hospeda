import { z } from 'zod';
import { BaseAuditFields } from '../../common/audit.schema.js';
import { UserIdSchema } from '../../common/id.schema.js';
import { VenueReservationKindEnumSchema } from '../../enums/venue-reservation-kind.schema.js';
import { VenueReservationStatusEnumSchema } from '../../enums/venue-reservation-status.schema.js';
import {
    VENUE_RESERVATION_CAPACITY_MAX,
    VENUE_RESERVATION_CAPACITY_MIN,
    VENUE_RESERVATION_NAME_MAX,
    VENUE_RESERVATION_NOTE_MAX,
    VENUE_RESERVATION_PARTY_SIZE_MAX,
    VENUE_RESERVATION_PARTY_SIZE_MIN,
    VENUE_RESERVATION_PHONE_MAX,
    VENUE_RESERVATION_SHORT_CODE_LENGTH
} from './venue-reservation.constants.js';

/** Calendar date, `YYYY-MM-DD` (a Postgres `date` comes back as this string). */
export const VenueReservationDateSchema = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'zodError.venueReservation.date.format' });

/** Time of day as the API speaks it: `HH:MM`, 24-hour. */
export const VenueReservationTimeSchema = z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'zodError.venueReservation.time.format' });

/**
 * A stored `time` column. Postgres returns `HH:MM:SS` for a value written as
 * `HH:MM`, so the row schema accepts both; the views project it back to `HH:MM`.
 */
const StoredTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, {
    message: 'zodError.venueReservation.time.format'
});

/** Party size: a whole number of people. */
export const VenueReservationPartySizeSchema = z
    .number({ message: 'zodError.venueReservation.partySize.invalid' })
    .int({ message: 'zodError.venueReservation.partySize.invalid' })
    .min(VENUE_RESERVATION_PARTY_SIZE_MIN, { message: 'zodError.venueReservation.partySize.range' })
    .max(VENUE_RESERVATION_PARTY_SIZE_MAX, {
        message: 'zodError.venueReservation.partySize.range'
    });

/** Nightly capacity of a venue: one integer of people. */
export const VenueReservationTotalCapacitySchema = z
    .number({ message: 'zodError.venueReservation.totalCapacity.invalid' })
    .int({ message: 'zodError.venueReservation.totalCapacity.invalid' })
    .min(VENUE_RESERVATION_CAPACITY_MIN, {
        message: 'zodError.venueReservation.totalCapacity.range'
    })
    .max(VENUE_RESERVATION_CAPACITY_MAX, {
        message: 'zodError.venueReservation.totalCapacity.range'
    });

/**
 * `venue_reservation_setting` row: the reservation configuration of one venue
 * (1 to 1). `totalCapacity` is the whole capacity model of this stage: people
 * per night, nothing finer (HOS-2275 6.1).
 */
export const VenueReservationSettingSchema = z.object({
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    totalCapacity: VenueReservationTotalCapacitySchema,
    isEnabled: z.boolean(),
    ...BaseAuditFields
});

/** Inferred type of {@link VenueReservationSettingSchema}. */
export type VenueReservationSetting = z.infer<typeof VenueReservationSettingSchema>;

/**
 * `venue_reservation` row. It mirrors the table; the views the API serves
 * (`venue-reservation.access.schema.ts`) are projections of it.
 *
 * `contactName` and `contactPhone` are nullable ONLY because the retention
 * cron blanks them (`anonymizedAt` set). A live reservation always has both.
 */
export const VenueReservationSchema = z.object({
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    userId: UserIdSchema,
    kind: VenueReservationKindEnumSchema,
    /** The SERVICE date: the night starts on this day even if it ends after midnight. */
    reservationDate: VenueReservationDateSchema,
    /** Requested arrival time. Informative: it is not a slot. */
    reservationTime: StoredTimeSchema,
    partySize: VenueReservationPartySizeSchema,
    status: VenueReservationStatusEnumSchema,
    contactName: z.string().max(VENUE_RESERVATION_NAME_MAX).nullable(),
    contactPhone: z.string().max(VENUE_RESERVATION_PHONE_MAX).nullable(),
    note: z.string().max(VENUE_RESERVATION_NOTE_MAX).nullable(),
    shortCode: z.string().length(VENUE_RESERVATION_SHORT_CODE_LENGTH),
    requestedAt: z.coerce.date(),
    expiresAt: z.coerce.date(),
    decidedAt: z.coerce.date().nullable(),
    decidedById: UserIdSchema.nullable(),
    decisionNote: z.string().max(VENUE_RESERVATION_NOTE_MAX).nullable(),
    checkedInAt: z.coerce.date().nullable(),
    cancelledAt: z.coerce.date().nullable(),
    anonymizedAt: z.coerce.date().nullable(),
    ...BaseAuditFields
});

/** Inferred type of {@link VenueReservationSchema}. */
export type VenueReservation = z.infer<typeof VenueReservationSchema>;
