/**
 * Write budget of the guest's venue reservation request (HOS-2275, spec 6.5).
 *
 * Five requests per hour per account. The window is long on purpose: a request
 * holds people against a venue's night until the venue answers (up to 24 hours),
 * so the cost of spamming it is borne by the venue, and the budget is what keeps
 * one account from pinning a whole night. The per-venue cap of three pending
 * requests (AC-13) is a separate, business-level rule the service enforces.
 *
 * @module middlewares/venue-reservation-rate-limits
 */

import { createSlidingWindowPerUserRateLimit } from './rate-limit';

/** One hour. */
export const VENUE_RESERVATION_REQUEST_WINDOW_MS = 3_600_000;

/** Requests one account may make inside the window. */
export const VENUE_RESERVATION_REQUEST_MAX = 5;

/** Per-user sliding-window limiter of `POST /protected/venue-reservations`. */
export const venueReservationRequestRateLimit = createSlidingWindowPerUserRateLimit({
    windowMs: VENUE_RESERVATION_REQUEST_WINDOW_MS,
    max: VENUE_RESERVATION_REQUEST_MAX,
    keyPrefix: 'venue-reservation:request'
});

/** One hour. */
export const VENUE_GROUP_JOIN_WINDOW_MS = 3_600_000;

/** Joins one account may make inside the window. */
export const VENUE_GROUP_JOIN_MAX = 10;

/**
 * Per-user sliding-window limiter of `POST /protected/venue-group-invites/:token/join`
 * (HOS-2277). Ten per hour: enough for a real person invited to several groups, and
 * a ceiling on someone guessing tokens (a 128-bit token cannot be guessed, the budget
 * is only a second line).
 */
export const venueGroupJoinRateLimit = createSlidingWindowPerUserRateLimit({
    windowMs: VENUE_GROUP_JOIN_WINDOW_MS,
    max: VENUE_GROUP_JOIN_MAX,
    keyPrefix: 'venue-group:join'
});
