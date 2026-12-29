import { z } from 'zod';

/** Argentine calendar month accepted by billing insight reads. */
export const InsightsMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const money = z.number().int();
const count = z.number().int().nonnegative();

/** Collected cash and adjustments in an Argentine calendar month. */
export const InsightsCollectedMonthSchema = z.object({
    month: InsightsMonthSchema,
    grossMinor: money,
    bySource: z.object({ subscriptions: money, manual: money, oneTimeAddons: money }),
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
