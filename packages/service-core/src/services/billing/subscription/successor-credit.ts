import { BILLING_CYCLE_MONTHS, type BillingCycle, BillingCycleSchema } from '@repo/schemas';
import { addCalendarMonths } from '@repo/utils';
import { z } from 'zod';
import { scheduleSuccessorFirstCharge } from './start-succession.service.js';

const creditInputSchema = z.strictObject({
    paidAmountMinor: z.number().int().nonnegative(),
    periodStart: z.date(),
    periodEnd: z.date(),
    now: z.date(),
    targetAmountMinor: z.number().int().positive(),
    targetCycle: BillingCycleSchema
});
const scheduleInputSchema = z.strictObject({
    authorizationWindowEndsAt: z.date(),
    bornAt: z.date(),
    creditDays: z.number().int().nonnegative()
});
const DAY_MS = 24 * 60 * 60 * 1000;

/** The integer credit consumed by a successor under DEC-SUB-006(c), implication 6, AC:B8b:7. */
export interface SuccessorCredit {
    readonly creditDays: number;
    readonly unusedMinor: number;
}

/**
 * An exact amount of money in minor units, `numerator / denominator`. Kept unrounded so a value
 * carried through several plan changes (HOS-4489) is neither inflated nor cut at each hop.
 */
export interface UnusedValue {
    readonly numerator: bigint;
    readonly denominator: bigint;
}

const ceilRatio = (numerator: bigint, denominator: bigint): bigint =>
    (numerator + denominator - 1n) / denominator;

/** The part of a paid period not used at `now` (DEC-SUB-006), as an exact value. */
export function computeUnusedPeriodValue(input: {
    readonly paidAmountMinor: number;
    readonly periodStart: Date;
    readonly periodEnd: Date;
    readonly now: Date;
}): UnusedValue {
    const periodMs = input.periodEnd.getTime() - input.periodStart.getTime();
    if (periodMs <= 0) throw new RangeError('Covered period must have positive duration');
    const remainingMs = Math.max(
        0,
        Math.min(periodMs, input.periodEnd.getTime() - input.now.getTime())
    );
    return {
        numerator: BigInt(input.paidAmountMinor) * BigInt(remainingMs),
        denominator: BigInt(periodMs)
    };
}

/** Converts a value into days of the target option from `now`, rounded up so none is lost. */
export function convertUnusedValueToCredit(input: {
    readonly unused: UnusedValue;
    readonly now: Date;
    readonly targetAmountMinor: number;
    readonly targetCycle: BillingCycle;
}): SuccessorCredit {
    const { numerator, denominator } = input.unused;
    const targetEnd = addCalendarMonths({
        from: input.now,
        months: BILLING_CYCLE_MONTHS[input.targetCycle],
        dayOverflow: 'clamp'
    });
    const targetMs = targetEnd.getTime() - input.now.getTime();
    if (targetMs <= 0) throw new RangeError('Target cycle must have positive duration');
    const unusedMinor = Number(ceilRatio(numerator, denominator));
    const creditDays = Number(
        ceilRatio(
            numerator * BigInt(targetMs),
            denominator * BigInt(input.targetAmountMinor) * BigInt(DAY_MS)
        )
    );
    if (!Number.isSafeInteger(unusedMinor) || !Number.isSafeInteger(creditDays))
        throw new RangeError('Successor credit exceeds the safe integer range');
    return { creditDays, unusedMinor };
}

/**
 * What is left at `now` of a value that a subscription received as `creditDays` when it was born
 * (HOS-4489). The subscription uses the value evenly over those days. The first-charge date is
 * not read on purpose: it can include unpaid days of the checkout window.
 */
export function computeRemainingCreditValue(input: {
    readonly granted: UnusedValue;
    readonly creditDays: number;
    readonly bornAt: Date;
    readonly now: Date;
}): UnusedValue {
    const creditMs = input.creditDays * DAY_MS;
    if (creditMs <= 0) return { numerator: 0n, denominator: 1n };
    const elapsedMs = input.now.getTime() - input.bornAt.getTime();
    const remainingMs = Math.max(0, Math.min(creditMs, creditMs - elapsedMs));
    return {
        numerator: input.granted.numerator * BigInt(remainingMs),
        denominator: input.granted.denominator * BigInt(creditMs)
    };
}

/** Computes value credit with integer ratios and rounds days up so no paid value is lost. */
export function computeSuccessorCreditDays(
    input: z.input<typeof creditInputSchema>
): SuccessorCredit {
    const value = creditInputSchema.parse(input);
    return convertUnusedValueToCredit({
        unused: computeUnusedPeriodValue(value),
        now: value.now,
        targetAmountMinor: value.targetAmountMinor,
        targetCycle: value.targetCycle
    });
}

/** Schedules the first charge after the B3 window or DEC-SUB-006 value credit, whichever is later. */
export function scheduleSuccessorFirstChargeWithCredit(
    input: z.input<typeof scheduleInputSchema>
): {
    readonly firstChargeAt: Date;
} {
    const value = scheduleInputSchema.parse(input);
    const defaultAt = scheduleSuccessorFirstCharge({
        authorizationWindowEndsAt: value.authorizationWindowEndsAt
    }).firstChargeAt;
    const creditAt = new Date(value.bornAt.getTime() + value.creditDays * DAY_MS);
    return { firstChargeAt: new Date(Math.max(defaultAt.getTime(), creditAt.getTime())) };
}
