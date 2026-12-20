/**
 * Rate limit shared by the venue notification routes (HOS-2266): 60 per minute
 * per client, the bucket the spec asks for.
 *
 * @module routes/venue-notification/rate-limit
 */

/** `customRateLimit` option of every venue notification route. */
export const VENUE_NOTIFICATION_RATE_LIMIT = { requests: 60, windowMs: 60_000 } as const;
