/**
 * @file venue-reservation.constants.ts
 * @description Numeric rules and stable reason codes of venue reservations
 * (HOS-2275). One place, so the schema, the service, the crons and the tests
 * read the same number.
 */

/** Smallest party a reservation can ask for. */
export const VENUE_RESERVATION_PARTY_SIZE_MIN = 1;
/** Largest party a single reservation can ask for (spec 6.2 and AC-11). */
export const VENUE_RESERVATION_PARTY_SIZE_MAX = 50;

/** Smallest nightly capacity a venue can configure. */
export const VENUE_RESERVATION_CAPACITY_MIN = 1;
/** Largest nightly capacity a venue can configure (CHECK `1..5000`). */
export const VENUE_RESERVATION_CAPACITY_MAX = 5000;

/** Max length of the contact name (PII). */
export const VENUE_RESERVATION_NAME_MAX = 120;
/** Max length of the E.164 phone (PII). */
export const VENUE_RESERVATION_PHONE_MAX = 30;
/** Max length of the guest note and of a decision note. */
export const VENUE_RESERVATION_NOTE_MAX = 300;
/** Length of the short code the guest shows at the door (`varchar(8)`). */
export const VENUE_RESERVATION_SHORT_CODE_LENGTH = 8;

/** The earliest a reservation can be asked for: now plus this many hours (OQ-12). */
export const VENUE_RESERVATION_MIN_LEAD_HOURS = 2;
/** The latest a reservation can be asked for: now plus this many days (OQ-12). */
export const VENUE_RESERVATION_MAX_LEAD_DAYS = 60;

/** How long a venue has to answer a request (OQ-1). */
export const VENUE_RESERVATION_RESPONSE_WINDOW_HOURS = 24;
/** A request also expires this many hours before the arrival (OQ-1). */
export const VENUE_RESERVATION_EXPIRY_BEFORE_ARRIVAL_HOURS = 1;
/** The guest can cancel until this many hours before the arrival (OQ-2). */
export const VENUE_RESERVATION_GUEST_CANCEL_CUTOFF_HOURS = 2;

/** Max pending (`REQUESTED`) reservations one user may hold at one venue. */
export const VENUE_RESERVATION_MAX_PENDING_PER_USER = 3;

/** PII is anonymized this many days after the reservation date (OQ-3). */
export const VENUE_RESERVATION_RETENTION_DAYS = 90;

/** The zone in which a reservation date and time are read. */
export const VENUE_RESERVATION_TIME_ZONE = 'America/Argentina/Buenos_Aires';

/**
 * Stable machine-readable reasons a venue reservation operation refuses with.
 *
 * They travel as `details.reason` of the service error, and the routes publish
 * them as-is. The first four are fixed by the spec (6.3, 6.5, AC-1, AC-3,
 * AC-8); the rest name the other business rules so a client can tell them
 * apart.
 */
export const VENUE_RESERVATION_REASONS = {
    NO_AVAILABILITY: 'NO_AVAILABILITY',
    INVALID_TRANSITION: 'INVALID_TRANSITION',
    TOO_LATE_TO_CANCEL: 'TOO_LATE_TO_CANCEL',
    KIND_NOT_ALLOWED_FOR_BUSINESS_LINE: 'KIND_NOT_ALLOWED_FOR_BUSINESS_LINE',
    OUTSIDE_BOOKING_WINDOW: 'OUTSIDE_BOOKING_WINDOW',
    RESERVATIONS_DISABLED: 'RESERVATIONS_DISABLED',
    PARTY_SIZE_EXCEEDS_CAPACITY: 'PARTY_SIZE_EXCEEDS_CAPACITY',
    OUTSIDE_OPENING_HOURS: 'OUTSIDE_OPENING_HOURS',
    PENDING_LIMIT_REACHED: 'PENDING_LIMIT_REACHED',
    DUPLICATE_REQUEST: 'DUPLICATE_REQUEST',
    /** A venue with CONFIRMED reservations cannot be purged (OQ-9 of HOS-2260). */
    HAS_CONFIRMED_RESERVATIONS: 'HAS_CONFIRMED_RESERVATIONS'
} as const;

/** A stable reason a venue reservation operation refuses with. */
export type VenueReservationReason =
    (typeof VENUE_RESERVATION_REASONS)[keyof typeof VENUE_RESERVATION_REASONS];

const VENUE_RESERVATION_REASON_VALUES: ReadonlySet<string> = new Set(
    Object.values(VENUE_RESERVATION_REASONS)
);

/**
 * Whether a value is one of the stable venue reservation reasons. The API
 * publishes `details.reason` only for these (the client branches on it).
 *
 * @param value - A `reason` carried by a service error, or anything else.
 */
export function isVenueReservationReason(value: unknown): value is VenueReservationReason {
    return typeof value === 'string' && VENUE_RESERVATION_REASON_VALUES.has(value);
}

/**
 * The reservation kind each venue business line offers (spec 6.4): a `food`
 * line takes TABLE reservations, a `nightlife` line takes VIP ones. The public
 * projector publishes the resulting kinds so the web never reads business lines.
 */
export const VENUE_RESERVATION_KIND_BY_BUSINESS_LINE = {
    food: 'TABLE',
    nightlife: 'VIP'
} as const;
