import { z } from 'zod';
import { LimitKeyEnum } from '../../catalog/key-enums.js';

/** Parameters for the owner plan change route. */
export const SubscriptionPlanChangeParamsSchema = z.strictObject({ subscriptionId: z.uuid() });

/**
 * Destination and optional selection of what stays published, as ids by limit key; the server
 * chooses direction.
 * `payerEmail` is required, like the signup's (HOS-2218): the payer declares the
 * provider account email that will authorize a succession. It is not a confirmed
 * email and is never stored as one; the form prefills the one already declared.
 */
export const SubscriptionPlanChangeRequestSchema = z.strictObject({
    billingOptionId: z.uuid(),
    payerEmail: z.string().trim().email().max(255),
    keepSelection: z.record(z.string(), z.array(z.string())).optional()
});

/**
 * What a downgrade leaves over under one limit of the target plan (HOS-55): how many are published,
 * how many exceed it, which ones go down and by which order.
 */
export const DowngradeSurplusEntrySchema = z.strictObject({
    limitKey: z.enum([
        LimitKeyEnum.MAX_ACCOMMODATIONS,
        LimitKeyEnum.MAX_COMPLEX_UNITS,
        LimitKeyEnum.MAX_HOTEL_ROOMS
    ]),
    targetLimit: z.number().int().nonnegative(),
    publishedCount: z.number().int().positive(),
    surplusCount: z.number().int().positive(),
    willLower: z.array(z.strictObject({ id: z.uuid() })),
    criterion: z.enum(['MOST_RECENTLY_PUBLISHED_FIRST', 'OLDEST_PUBLISHED_STAY'])
});
export type DowngradeSurplusEntry = z.infer<typeof DowngradeSurplusEntrySchema>;

/** Every successful plan change outcome. */
export const SubscriptionPlanChangeResponseSchema = z.discriminatedUnion('outcome', [
    z.strictObject({
        outcome: z.literal('SUCCESSION'),
        subscriptionId: z.uuid(),
        checkoutUrl: z.url(),
        firstChargeAt: z.iso.datetime(),
        creditDays: z.number().int().nonnegative()
    }),
    z.strictObject({
        outcome: z.literal('DOWNGRADE'),
        effectiveAt: z.iso.datetime(),
        amountMinor: z.number().int().nonnegative(),
        replaced: z.literal(true).optional(),
        surplus: z.discriminatedUnion('applicable', [
            z.strictObject({ applicable: z.literal(false) }),
            z.strictObject({
                applicable: z.literal(true),
                limitKey: z.string(),
                targetLimit: z.number().int().nullable(),
                publishedCount: z.number().int(),
                surplusCount: z.number().int(),
                willLower: z.array(z.strictObject({ id: z.uuid() })),
                criterion: z.literal('MOST_RECENTLY_PUBLISHED_FIRST'),
                criterionI18nKey: z.literal('listing.notices.surplus.criterion')
            })
        ]),
        /**
         * One entry per limit with something left over. Sent only when units of a complex or a hotel
         * are left over; without it, `surplus` says it all. A strict client that does not know this
         * field would refuse the whole answer, and this way a common owner never gets it.
         */
        surpluses: z.array(DowngradeSurplusEntrySchema).optional()
    }),
    z.strictObject({ outcome: z.literal('REGRET'), amountMinor: z.number().int().nonnegative() })
]);

/** The destination a plan change is previewed for. */
export const SubscriptionPlanChangePreviewQuerySchema = z.strictObject({
    billingOptionId: z.uuid()
});

/**
 * What confirming a plan change would do, read without changing anything:
 * - `SUCCESSION`: it goes through a Mercado Pago authorization; the current plan stays until then.
 * - `DOWNGRADE`: nothing is paid now; the new plan starts on `effectiveAt`.
 * - `UNAVAILABLE`: it cannot be told in advance; the change itself answers why.
 */
export const SubscriptionPlanChangePreviewResponseSchema = z.discriminatedUnion('outcome', [
    z.strictObject({
        outcome: z.literal('SUCCESSION'),
        amountMinor: z.number().int().nonnegative(),
        firstChargeAt: z.iso.datetime()
    }),
    z.strictObject({
        outcome: z.literal('DOWNGRADE'),
        amountMinor: z.number().int().nonnegative(),
        effectiveAt: z.iso.datetime(),
        listingsToUnpublish: z.number().int().nonnegative()
    }),
    z.strictObject({ outcome: z.literal('UNAVAILABLE') })
]);
export type SubscriptionPlanChangePreviewResponse = z.infer<
    typeof SubscriptionPlanChangePreviewResponseSchema
>;
