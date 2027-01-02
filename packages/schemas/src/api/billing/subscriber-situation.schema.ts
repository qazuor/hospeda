import { z } from 'zod';

/**
 * The situations of a subscriber, one per customer and vertical, in order of precedence: a
 * customer with several titles takes the first that applies (HOS-3708). Cards, filters, list and
 * totals share this list, so they cannot count different people.
 */
export const SUBSCRIBER_SITUATIONS = [
    /** Active, with a known price. */
    'PAYING',
    /** In the grace period, with a known price. */
    'GRACE',
    /** Active or in the grace period, with no known price. */
    'PRICE_UNKNOWN',
    /** Paid by an agreement, whose payer carries the price. */
    'VIA_AGREEMENT',
    /** Suspended for not paying. */
    'UNPAID',
    /** Paused by a temporary courtesy. */
    'COURTESY',
    /** Paused for any other reason. */
    'PAUSED',
    /** Its cancellation is scheduled. */
    'LEAVING',
    /** Covered by a permanent grant. */
    'PERMANENT_GRANT',
    /** In a trial that has not ended. */
    'TRIAL',
    /** Only a recurring add-on is being charged. */
    'ADDON_ONLY',
    /** Every title it had is cancelled. */
    'CANCELLED'
] as const;

/** Runtime contract for {@link SUBSCRIBER_SITUATIONS}. */
export const SubscriberSituationSchema = z.enum(SUBSCRIBER_SITUATIONS);

/** One situation of {@link SUBSCRIBER_SITUATIONS}. */
export type SubscriberSituation = z.infer<typeof SubscriberSituationSchema>;
