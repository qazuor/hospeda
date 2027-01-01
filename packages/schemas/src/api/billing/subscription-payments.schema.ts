import { z } from 'zod';
import { EntityRefSchema } from '../../common/entity-ref.schema.js';

/** Payment statuses the `payment` table can hold (`ck_payment_status`). */
export const SUBSCRIPTION_PAYMENT_STATUSES = [
    'PENDING',
    'SUCCEEDED',
    'FAILED',
    'PARTIALLY_REFUNDED',
    'REFUNDED',
    'CHARGED_BACK'
] as const;

/** One provider payment of a subscription, as the refund screen lists it (HOS-2929). */
export const SubscriptionPaymentSchema = z.object({
    id: z.string().uuid(),
    /** Amount charged, in minor units. */
    amount: z.number().int().nonnegative(),
    /** ISO 4217 currency code. */
    currency: z.string().length(3),
    status: z.enum(SUBSCRIPTION_PAYMENT_STATUSES),
    /** Date of the provider fact. */
    factAt: z.string().datetime(),
    /** Amount already refunded (executed refunds), in minor units. */
    refundedAmount: z.number().int().nonnegative(),
    /**
     * Whether administrative action 14 may record a refund on it: the payment is `SUCCEEDED` or
     * `PARTIALLY_REFUNDED` (the same list the settlement itself enforces). It is a hint for the
     * screen; the settlement re-checks under lock.
     */
    settleable: z.boolean(),
    /** Whose payment it is, what it paid, how much and when. */
    ref: EntityRefSchema
});

/** One payment of a subscription. */
export type SubscriptionPayment = z.infer<typeof SubscriptionPaymentSchema>;

/** The payments of one subscription, newest first, whatever its class (HOS-2929). */
export const SubscriptionPaymentsResponseSchema = z.object({
    /** Whose subscription it is; it comes even when it has no payments. */
    subscription: EntityRefSchema,
    items: z.array(SubscriptionPaymentSchema)
});

/** Response of the subscription payments inspection. */
export type SubscriptionPaymentsResponse = z.infer<typeof SubscriptionPaymentsResponseSchema>;
