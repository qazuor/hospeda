import { z } from 'zod';
import { LimitKeyEnum } from '../../catalog/key-enums.js';
import { UNIT_NOUNS } from '../../enums/accommodation-unit.enum.js';

/** Parameters for the owner plan change route. */
export const SubscriptionPlanChangeParamsSchema = z.strictObject({ subscriptionId: z.uuid() });

/**
 * Destination and optional selection of what stays published, as ids by limit key; the server
 * chooses direction.
 * `payerEmail` is required, like the signup's (HOS-2218): the payer declares the
 * provider account email that will authorize a succession. It is not a confirmed
 * email and is never stored as one; the form prefills the one already declared.
 *
 * `keepSelection` absent does not always mean "keep what was stored": in a same-cycle downgrade it
 * clears it, like `{}`; only a change that goes through a new authorization keeps it. The difference
 * is that `{}` is an answer ("none in particular") and its owner is not reminded to choose units,
 * while an absent one is a choice not made yet (HOS-4114).
 *
 * `expectQueuedChange` (HOS-55) turns the request into "save this choice on the downgrade that is
 * already queued": the queued change must still target `billingOptionId` on that date, otherwise
 * it answers 409 and nothing is written nor asked of the payment provider.
 */
export const SubscriptionPlanChangeRequestSchema = z.strictObject({
    billingOptionId: z.uuid(),
    payerEmail: z.string().trim().email().max(255),
    keepSelection: z.record(z.string(), z.array(z.string())).optional(),
    expectQueuedChange: z.strictObject({ effectiveAt: z.iso.datetime() }).optional()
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
        creditDays: z.number().int().nonnegative(),
        /**
         * HOS-55: from a common plan to one for complexes or hotels. The owner sees the days and the
         * date above before leaving to Mercado Pago. Absent in every other change.
         */
        fromCommonPlan: z.literal(true).optional()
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

/**
 * The units of one family the owner can choose to keep published after a downgrade (HOS-55).
 * Sent only for a limit that leaves something over and still covers at least one.
 */
export const PlanChangeUnitChoiceSchema = z.strictObject({
    limitKey: z.enum([LimitKeyEnum.MAX_COMPLEX_UNITS, LimitKeyEnum.MAX_HOTEL_ROOMS]),
    /** How many of them the owner holds after the change. */
    targetLimit: z.number().int().positive(),
    /** Every published unit of the family, in the order the server keeps them when not chosen. */
    units: z.array(
        z.strictObject({
            id: z.uuid(),
            name: z.string(),
            listingName: z.string(),
            unitNoun: z.enum(UNIT_NOUNS)
        })
    ),
    /** The stored choice of a queued change that is still valid; empty when there is none. */
    selected: z.array(z.uuid())
});
export type PlanChangeUnitChoice = z.infer<typeof PlanChangeUnitChoiceSchema>;

/**
 * The common listings the owner can choose to keep published when a plan for complexes or hotels
 * holds fewer of them (HOS-55). The same shape as {@link PlanChangeUnitChoiceSchema}: `units` are
 * the published common listings, in the order the server keeps them when not chosen.
 */
export const PlanChangeListingChoiceSchema = z.strictObject({
    limitKey: z.literal(LimitKeyEnum.MAX_ACCOMMODATIONS),
    /** How many of them the owner holds after the change. */
    targetLimit: z.number().int().positive(),
    units: z.array(z.strictObject({ id: z.uuid(), name: z.string() })),
    /** The choice sent with a checkout still pending; empty when there is none. */
    selected: z.array(z.uuid())
});
export type PlanChangeListingChoice = z.infer<typeof PlanChangeListingChoiceSchema>;

/** The destination a plan change is previewed for. */
export const SubscriptionPlanChangePreviewQuerySchema = z.strictObject({
    billingOptionId: z.uuid()
});

/**
 * What confirming a plan change would do, read without changing anything:
 * - `SUCCESSION`: it goes through a Mercado Pago authorization; the current plan stays until then.
 * - `DOWNGRADE`: nothing is paid now; the new plan starts on `effectiveAt`.
 * - `UNAVAILABLE`: it cannot be told in advance; the change itself answers why.
 *
 * `units` travels only when the owner has units to choose between, and `listings` and
 * `fromCommonPlan` only from a common plan to one for complexes or hotels, so a strict client that
 * does not know a field still reads every other answer.
 */
export const SubscriptionPlanChangePreviewResponseSchema = z.discriminatedUnion('outcome', [
    z.strictObject({
        outcome: z.literal('SUCCESSION'),
        amountMinor: z.number().int().nonnegative(),
        firstChargeAt: z.iso.datetime(),
        fromCommonPlan: z.literal(true).optional(),
        listings: PlanChangeListingChoiceSchema.optional(),
        units: z.array(PlanChangeUnitChoiceSchema).optional()
    }),
    z.strictObject({
        outcome: z.literal('DOWNGRADE'),
        amountMinor: z.number().int().nonnegative(),
        effectiveAt: z.iso.datetime(),
        listingsToUnpublish: z.number().int().nonnegative(),
        units: z.array(PlanChangeUnitChoiceSchema).optional()
    }),
    z.strictObject({
        outcome: z.literal('UNAVAILABLE'),
        fromCommonPlan: z.literal(true).optional(),
        /**
         * Sent with `fromCommonPlan`, which here means it is only too close to the next charge:
         * from when the change is offered.
         */
        availableFrom: z.iso.datetime().optional()
    })
]);
export type SubscriptionPlanChangePreviewResponse = z.infer<
    typeof SubscriptionPlanChangePreviewResponseSchema
>;
