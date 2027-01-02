import { z } from 'zod';

/** Argentine calendar month accepted by billing insight reads. */
export const InsightsMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const money = z.number().int();
const count = z.number().int().nonnegative();

const chargeTotal = z.object({ amountMinor: money, count, unpricedCount: count });

/** Subscription collections and amounts due in the current Argentine month. */
export const InsightsExpectedMonthSchema = z.object({
    month: InsightsMonthSchema,
    collectedSubscriptionsMinor: money,
    upcoming: chargeTotal,
    overdue: chargeTotal,
    expectedMinor: money,
    withoutDateCount: count
});

/** Six Argentine calendar months of projected subscription charges. */
export const InsightsProjectionSchema = z.object({
    months: z
        .array(z.object({ month: InsightsMonthSchema, amountMinor: money, charges: count }))
        .length(6),
    unpricedCount: count,
    unscheduledCount: count
});

/** Collected cash and adjustments in an Argentine calendar month. */
export const InsightsCollectedMonthSchema = z.object({
    month: InsightsMonthSchema,
    grossMinor: money,
    /** Disjoint: an agreement payer's money is only in `agreements`, whatever its method. */
    bySource: z.object({
        subscriptions: money,
        manual: money,
        oneTimeAddons: money,
        agreements: money
    }),
    refundsMinor: money,
    chargebacksLostMinor: money,
    netMinor: money,
    payments: count,
    withoutAmountCount: count,
    approximateRefunds: count,
    inReview: z.object({ knownMinor: money, count, withoutAmountCount: count }),
    undated: z.object({ amountMinor: money, count }),
    disputedMinor: money
});
