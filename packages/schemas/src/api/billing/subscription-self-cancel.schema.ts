import { z } from 'zod';
import { BillingCycleSchema } from '../../catalog/plan-publication.schema.js';
import { CancellationReasonSchema } from '../../enums/cancellation-reason.schema.js';
import { DowngradeSurplusEntrySchema } from './subscription-plan-change.schema.js';
import { SignupRejectionCauseSchema } from './subscription-start.schema.js';

/** Principal statuses with a self-service surface (cancel, pause, change plan). */
export const SETTLED_OWN_SUBSCRIPTION_STATUSES = [
    'ACTIVE',
    'GRACE_PERIOD',
    'SUSPENDED',
    'CANCEL_SCHEDULED',
    'PAUSED'
] as const;

/** The status an owner confirmed a cancellation over. */
export const SelfCancellationExpectedStatusSchema = z.enum(SETTLED_OWN_SUBSCRIPTION_STATUSES);
export type SelfCancellationExpectedStatus = z.infer<typeof SelfCancellationExpectedStatusSchema>;

/** Self-service cancellation request; both fields are optional. */
export const SubscriptionCancellationRequestSchema = z.strictObject({
    /** Closed-list reason given by the owner when cancelling. */
    reason: CancellationReasonSchema.optional(),
    /** When sent, the cancellation is refused with 409 if the subscription has another status. */
    expectedStatus: SelfCancellationExpectedStatusSchema.optional()
});
export type SubscriptionCancellationRequest = z.infer<typeof SubscriptionCancellationRequestSchema>;

/** The plan and billing option this subscription is ANCHORED to (never the current catalog version); amount in minor units, list price without promotions. */
export const OwnSubscriptionPlanSchema = z.object({
    slug: z.string().min(1),
    name: z.string().min(1),
    amount: z.number().int().nonnegative(),
    currency: z.literal('ARS'),
    cycle: BillingCycleSchema
});

/** The next charge the provider will make, only for an ACTIVE card subscription whose provider date is known and in the future; amount composes live promotions and a scheduled change effective on that date. Null otherwise. */
export const OwnSubscriptionNextChargeSchema = z
    .object({
        at: z.string().datetime(),
        amount: z.number().int().nonnegative(),
        currency: z.literal('ARS')
    })
    .nullable();

/**
 * The two statuses Mi suscripcion shows but offers no action on (HOS-2553): a checkout
 * waiting for authorization and a declined charge.
 */
export const UNSETTLED_OWN_SUBSCRIPTION_STATUSES = [
    'PENDING_AUTHORIZATION',
    'CHARGE_DECLINED'
] as const;

/** What a `PENDING_AUTHORIZATION` row offers; see `pendingAuthorization` on the own-subscriptions row. */
export const PENDING_AUTHORIZATION_STATES = [
    'open',
    'expired',
    'preparing',
    'unavailable'
] as const;

/** A principal subscription shown on the owner's billing page. */
export const OwnSubscriptionsResponseSchema = z.object({
    /** Effective permanent-grant coverage: one entry per live anchor. */
    permanentGrants: z
        .array(
            z.object({
                vertical: z.string(),
                plan: OwnSubscriptionPlanSchema.pick({ slug: true, name: true })
            })
        )
        .optional(),
    subscriptions: z.array(
        z.object({
            id: z.string().uuid(),
            /** Successor link for identifying a subscription replaced by an active successor. */
            predecessorId: z.string().uuid().nullable().optional(),
            vertical: z.string(),
            status: z.enum([
                ...SETTLED_OWN_SUBSCRIPTION_STATUSES,
                ...UNSETTLED_OWN_SUBSCRIPTION_STATUSES
            ]),
            paymentMethod: z.enum(['CARD', 'MANUAL']),
            serviceEndsAt: z.string().datetime().nullable(),
            graceEndsAt: z.string().datetime().nullable(),
            createdAt: z.string().datetime(),
            /** A payment arrived after cancellation was already requested; addon billing outcome. */
            paidAfterCancellation: z.object({ recurringAddonsCut: z.boolean() }).nullable(),
            pause: z
                .object({
                    reason: z.enum(['CUSTOMER_REQUEST', 'COURTESY']),
                    expectedEndAt: z.string().datetime().nullable(),
                    /**
                     * HOS-4115: only for `COURTESY`, from when the owner can change plans by
                     * themselves. Null when they never can (partner, manual payer) or when the end
                     * is not known.
                     */
                    planChangeFrom: z.string().datetime().nullable().optional()
                })
                .nullable(),
            promo: z.object({ endsAt: z.string().datetime().nullable() }).nullable(),
            /** Remaining non-deferred courtesy months, using the billing calendar rule. */
            liveCourtesyMonths: z.number().int().nonnegative().optional(),
            succession: z
                .object({
                    checkoutOpen: z.literal(true),
                    checkoutDeadline: z.iso.datetime().nullable().optional(),
                    /** HOS-2344: the pending successor S40 can cancel. */
                    successorId: z.string().uuid().optional(),
                    /** HOS-2344: the successor's applied MP checkout, to resume it; null when none. */
                    checkoutUrl: z.url().nullable().optional(),
                    /** The plan, list price and cycle the open checkout is for. */
                    target: OwnSubscriptionPlanSchema.optional()
                })
                .nullable(),
            /**
             * HOS-4525: the last plan change, when Mercado Pago could not complete its payment
             * and that was less than seven days ago; this subscription was not changed.
             */
            declinedPlanChange: z
                .object({
                    declinedAt: z.string().datetime(),
                    target: OwnSubscriptionPlanSchema.pick({ slug: true, name: true })
                })
                .nullable()
                .optional(),
            /**
             * HOS-2381: the change queued on this subscription (`subscription_scheduled_change`),
             * with the instant it takes effect; null when nothing is queued.
             */
            scheduledChange: z
                .object({
                    effectiveAt: z.string().datetime(),
                    /** The plan, list price and cycle that start on that date. */
                    target: OwnSubscriptionPlanSchema.optional(),
                    /** The owner can still take it back: false for a plan migration or once its date arrived. */
                    undoable: z.boolean().optional(),
                    /**
                     * HOS-55: the queued option and what it leaves over in units, so the owner
                     * can change which ones stay. Both sent only when there is something to choose.
                     */
                    billingOptionId: z.uuid().optional(),
                    surpluses: z.array(DowngradeSurplusEntrySchema).optional()
                })
                .nullable()
                .optional(),
            /**
             * HOS-2714: what the owner can do with a `PENDING_AUTHORIZATION` row, resolved by the
             * server with its own clock so the page never re-derives it.
             * - `state`: `open` (window open, link stored), `expired` (window closed),
             *   `preparing` (the provider creation has not completed yet), `unavailable`
             *   (no usable link: a rejected or unapplied creation, a manual row, no window).
             * - `cancellable`: S40 would accept the cancellation on the row's own preconditions
             *   (the same predicate S40 runs). A payment already being processed is only known
             *   to the provider, so the cancellation can still answer 409.
             * - `checkoutUrl`: the sanitized link stored for THIS attempt; non-null only in `open`.
             * - `windowEndsAt`: when the authorization window closes.
             * - `rejection` (HOS-2728): present only in `unavailable` while the window is open,
             *   when the provider refused to create the authorization. `cause` is the measured
             *   reading (`PAYER_EMAIL_NOT_ACCEPTED`, `PAYER_SITE_MISMATCH`, else `CREATION_FAILED`); `payerEmail` is the
             *   email the payer DECLARED for this attempt (never a confirmed one), and
             *   `billingOptionId` is what a retry sends to S1, which re-creates on this same row.
             * Null on every other status.
             */
            pendingAuthorization: z
                .object({
                    state: z.enum(PENDING_AUTHORIZATION_STATES),
                    cancellable: z.boolean(),
                    checkoutUrl: z.url().nullable(),
                    windowEndsAt: z.iso.datetime().nullable(),
                    rejection: z
                        .object({
                            cause: SignupRejectionCauseSchema,
                            payerEmail: z.string().nullable(),
                            billingOptionId: z.string().uuid()
                        })
                        .optional()
                })
                .nullable()
                .optional(),
            plan: OwnSubscriptionPlanSchema,
            nextCharge: OwnSubscriptionNextChargeSchema
        })
    ),
    /** Deferred courtesy terms from glossary §2.6, for display only. */
    deferredCourtesies: z.array(
        z.object({
            courtesyGrantId: z.string().uuid(),
            vertical: z.string(),
            balanceMonths: z.number().int().nonnegative()
        })
    ),
    /**
     * The last subscription that ended in each vertical where the owner has none left, so the
     * page can say when it ended and offer to subscribe again. Absent when there is none.
     */
    endedSubscriptions: z
        .array(
            z.object({
                subscriptionId: z.string().uuid(),
                vertical: z.string(),
                endedAt: z.string().datetime(),
                plan: OwnSubscriptionPlanSchema.pick({ slug: true, name: true }),
                /**
                 * Whether the provider confirmed that nothing of it, add-ons included, can
                 * charge again. Absent means unknown and must be read as `false`.
                 */
                chargesStopped: z.boolean().optional()
            })
        )
        .optional(),
    /** Recent declined signups with no live subscription in their vertical (HOS-2064). */
    declinedSignups: z
        .array(
            z.object({
                subscriptionId: z.string().uuid(),
                vertical: z.string(),
                billingOptionId: z.string().uuid(),
                declaredPayerEmail: z.string().nullable(),
                declinedAt: z.string().datetime(),
                plan: z.object({ slug: z.string(), name: z.string() })
            })
        )
        .default([]),
    /**
     * Declined signups whose seven-day retry window has passed, with no live subscription and no
     * newer attempt in their vertical (HOS-2193). The page offers a fresh start for that vertical.
     */
    expiredDeclinedSignups: z
        .array(
            z.object({
                subscriptionId: z.string().uuid(),
                vertical: z.string(),
                declinedAt: z.string().datetime(),
                plan: z.object({ slug: z.string(), name: z.string() })
            })
        )
        .default([])
});

/** Recurrent addon effects disclosed before confirming cancellation. */
export const CancellationPreviewAddonSchema = z.object({
    addonInstanceId: z.string().uuid(),
    name: z.string(),
    price: z.number().int(),
    currency: z.literal('ARS'),
    cycle: z.enum(['monthly', 'quarterly', 'semiannual', 'annual']),
    whenOff: z.enum(['CHARGE_CUT_TODAY', 'AT_SERVICE_END', 'TODAY'])
});

/** A cancellation preview, discriminated by the subscription's current origin. */
export const SubscriptionCancellationPreviewResponseSchema = z.discriminatedUnion('origin', [
    z.object({
        subscriptionId: z.string().uuid(),
        vertical: z.string(),
        paymentMethod: z.enum(['CARD', 'MANUAL']),
        origin: z.literal('ACTIVE'),
        serviceEndsAt: z.string().datetime(),
        addons: z.array(CancellationPreviewAddonSchema)
    }),
    z.object({
        subscriptionId: z.string().uuid(),
        vertical: z.string(),
        paymentMethod: z.enum(['CARD', 'MANUAL']),
        origin: z.literal('GRACE_PERIOD'),
        graceEndsAt: z.string().datetime(),
        addons: z.array(CancellationPreviewAddonSchema)
    }),
    z.object({
        subscriptionId: z.string().uuid(),
        vertical: z.string(),
        paymentMethod: z.enum(['CARD', 'MANUAL']),
        origin: z.literal('SUSPENDED'),
        addons: z.array(CancellationPreviewAddonSchema)
    }),
    z.object({
        subscriptionId: z.string().uuid(),
        vertical: z.string(),
        paymentMethod: z.enum(['CARD', 'MANUAL']),
        origin: z.literal('PAUSED'),
        serviceEndsAt: z.string().datetime(),
        basis: z.enum(['NOW', 'CREDIT']),
        courtesyMonthsLost: z.number().int().nonnegative(),
        addons: z.array(CancellationPreviewAddonSchema)
    }),
    z.object({
        subscriptionId: z.string().uuid(),
        vertical: z.string(),
        paymentMethod: z.enum(['CARD', 'MANUAL']),
        origin: z.literal('CANCEL_SCHEDULED'),
        serviceEndsAt: z.string().datetime(),
        addons: z.array(CancellationPreviewAddonSchema)
    })
]);

/** Minimal result of a self-service cancellation act. */
export const SubscriptionCancellationResponseSchema = z.object({
    subscriptionId: z.string().uuid(),
    outcome: z.enum(['SCHEDULED', 'ALREADY_SCHEDULED', 'CANCELLED', 'ALREADY_CANCELLED']),
    serviceEndsAt: z.string().datetime().nullable(),
    /**
     * Whether the provider confirmed that nothing of this subscription can charge again. Present
     * only when this request ended it; absent means unknown, never `true`.
     */
    chargesStopped: z.boolean().optional()
});

/** Path parameters for a self-service cancellation route. */
export const SubscriptionCancellationParamsSchema = z.object({ subscriptionId: z.string().uuid() });
