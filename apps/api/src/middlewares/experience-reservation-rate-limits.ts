/**
 * Write budget of a traveller's departure reservation request (HOS-1040): five
 * per hour per account, as for venue reservations.
 *
 * @module middlewares/experience-reservation-rate-limits
 */

import { createSlidingWindowPerUserRateLimit } from './rate-limit';

/** Per-user sliding-window limiter of `POST /protected/experience-departure-reservations`. */
export const experienceReservationRequestRateLimit = createSlidingWindowPerUserRateLimit({
    windowMs: 3_600_000,
    max: 5,
    keyPrefix: 'experience-reservation:request'
});
