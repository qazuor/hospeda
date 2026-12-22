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

/** Smallest party that can be a named group (HOS-2277, owner decision #42). */
export const VENUE_RESERVATION_GROUP_MIN_PARTY_SIZE = 2;
/** Shortest group name, after trimming (HOS-2277). */
export const VENUE_RESERVATION_GROUP_NAME_MIN = 3;
/** Longest group name, after trimming (`varchar(80)`). */
export const VENUE_RESERVATION_GROUP_NAME_MAX = 80;
/** Length of the group invite token: 16 random bytes as hex (128 bits). */
export const VENUE_RESERVATION_GROUP_TOKEN_LENGTH = 32;
/** Max length of a group member's copied display name (PII, `varchar(120)`). */
export const VENUE_RESERVATION_MEMBER_NAME_MAX = 120;
/**
 * Conservative URL detector for free text that must never carry a link (the group
 * name is shown to other people and to the venue). It matches a scheme, `www.`, or a
 * bare `name.tld` shape with an alphabetic TLD of 2 or more letters.
 */
export const VENUE_RESERVATION_URL_PATTERN =
    /(?:https?:\/\/|ftp:\/\/|www\.|\b[a-z0-9][a-z0-9-]*\.(?:[a-z]{2,})(?:\/|\b))/i;

/** Birthday benefit: longest title per language (HOS-2278). */
export const VENUE_BIRTHDAY_BENEFIT_TITLE_MAX = 80;
/** Birthday benefit: longest description per language (HOS-2278). */
export const VENUE_BIRTHDAY_BENEFIT_DESCRIPTION_MAX = 300;
/** Birthday benefit: smallest allowed `minPartySize`. */
export const VENUE_BIRTHDAY_BENEFIT_MIN_PARTY_MIN = 2;
/** Birthday benefit: largest allowed `minPartySize`. */
export const VENUE_BIRTHDAY_BENEFIT_MIN_PARTY_MAX = 50;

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
    /** HOS-3194: attendance cannot be marked before the reservation day (Argentina time). */
    TOO_EARLY_TO_MARK: 'TOO_EARLY_TO_MARK',
    KIND_NOT_ALLOWED_FOR_BUSINESS_LINE: 'KIND_NOT_ALLOWED_FOR_BUSINESS_LINE',
    OUTSIDE_BOOKING_WINDOW: 'OUTSIDE_BOOKING_WINDOW',
    RESERVATIONS_DISABLED: 'RESERVATIONS_DISABLED',
    PARTY_SIZE_EXCEEDS_CAPACITY: 'PARTY_SIZE_EXCEEDS_CAPACITY',
    OUTSIDE_OPENING_HOURS: 'OUTSIDE_OPENING_HOURS',
    PENDING_LIMIT_REACHED: 'PENDING_LIMIT_REACHED',
    DUPLICATE_REQUEST: 'DUPLICATE_REQUEST',
    /** A venue with CONFIRMED reservations cannot be purged (OQ-9 of HOS-2260). */
    HAS_CONFIRMED_RESERVATIONS: 'HAS_CONFIRMED_RESERVATIONS',
    /** HOS-2277: the venue does not accept named groups (`allows_groups = false`). */
    GROUPS_NOT_ALLOWED: 'GROUPS_NOT_ALLOWED',
    /** HOS-2277: every seat of the group is taken (`partySize - 1` members). */
    GROUP_FULL: 'GROUP_FULL',
    /** HOS-2277: the account already confirmed for this group (or organizes it). */
    ALREADY_MEMBER: 'ALREADY_MEMBER',
    /** HOS-2277: the organizer closed the invite link. */
    GROUP_CLOSED: 'GROUP_CLOSED',
    /** HOS-2278: the venue has no active birthday benefit. */
    BIRTHDAY_NOT_AVAILABLE: 'BIRTHDAY_NOT_AVAILABLE',
    /** HOS-2278: the party is smaller than the benefit's minimum. */
    BIRTHDAY_MIN_PARTY: 'BIRTHDAY_MIN_PARTY',
    /** HOS-2278: the service date's weekday is not one the benefit covers. */
    BIRTHDAY_DAY_NOT_VALID: 'BIRTHDAY_DAY_NOT_VALID'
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
