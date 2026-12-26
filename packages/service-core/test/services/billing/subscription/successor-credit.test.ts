import { describe, expect, it } from 'vitest';
import {
    computeRemainingCreditValue,
    computeSuccessorCreditDays,
    convertUnusedValueToCredit,
    scheduleSuccessorFirstChargeWithCredit
} from '../../../../src/services/billing/subscription/successor-credit';

const start = new Date('2026-04-01T00:00:00.000Z');
const end = new Date('2026-05-01T00:00:00.000Z');
const middle = new Date('2026-04-16T00:00:00.000Z');

describe('DEC-SUB-006 value credit', () => {
    it('covers half the cycle at the same price', () => {
        const result = computeSuccessorCreditDays({
            paidAmountMinor: 3000,
            periodStart: start,
            periodEnd: end,
            now: middle,
            targetAmountMinor: 3000,
            targetCycle: 'monthly'
        });
        expect(result).toEqual({ creditDays: 15, unusedMinor: 1500 });
    });

    it('covers half as many days at twice the price', () => {
        const result = computeSuccessorCreditDays({
            paidAmountMinor: 3000,
            periodStart: start,
            periodEnd: end,
            now: middle,
            targetAmountMinor: 6000,
            targetCycle: 'monthly'
        });
        expect(result.creditDays).toBe(8);
    });

    it('covers more days on an annual option with a lower daily price', () => {
        const result = computeSuccessorCreditDays({
            paidAmountMinor: 3000,
            periodStart: start,
            periodEnd: end,
            now: middle,
            targetAmountMinor: 12000,
            targetCycle: 'annual'
        });
        expect(result.creditDays).toBe(46);
    });

    it('rounds a fractional credit day upward', () => {
        const result = computeSuccessorCreditDays({
            paidAmountMinor: 100,
            periodStart: start,
            periodEnd: end,
            now: middle,
            targetAmountMinor: 3000,
            targetCycle: 'monthly'
        });
        expect(result.creditDays).toBe(1);
    });

    it('returns zero when the covered period ends', () => {
        const result = computeSuccessorCreditDays({
            paidAmountMinor: 3000,
            periodStart: start,
            periodEnd: end,
            now: end,
            targetAmountMinor: 3000,
            targetCycle: 'monthly'
        });
        expect(result).toEqual({ creditDays: 0, unusedMinor: 0 });
    });

    it('keeps B3 window plus one day for a small credit', () => {
        const bornAt = start;
        const authorizationWindowEndsAt = new Date(start.getTime() + 3 * 86400000);
        const result = scheduleSuccessorFirstChargeWithCredit({
            bornAt,
            authorizationWindowEndsAt,
            creditDays: 2
        });
        expect(result.firstChargeAt).toEqual(new Date(start.getTime() + 4 * 86400000));
    });

    it('moves the charge to the end of a large credit', () => {
        const bornAt = start;
        const authorizationWindowEndsAt = new Date(start.getTime() + 3 * 86400000);
        const result = scheduleSuccessorFirstChargeWithCredit({
            bornAt,
            authorizationWindowEndsAt,
            creditDays: 12
        });
        expect(result.firstChargeAt).toEqual(new Date(start.getTime() + 12 * 86400000));
    });
});

describe('HOS-4489 carried credit value', () => {
    const DAY = 86400000;
    const granted = { numerator: 1000n, denominator: 1n };
    const daysLater = (days: number) => new Date(start.getTime() + days * DAY);
    const remainingAt = (now: Date) =>
        convertUnusedValueToCredit({
            unused: computeRemainingCreditValue({ granted, creditDays: 10, bornAt: start, now }),
            now: start,
            targetAmountMinor: 3000,
            targetCycle: 'monthly'
        });

    it('uses the granted value evenly over the credit days', () => {
        expect(remainingAt(start)).toEqual({ creditDays: 10, unusedMinor: 1000 });
        expect(remainingAt(daysLater(3))).toEqual({ creditDays: 7, unusedMinor: 700 });
        expect(remainingAt(daysLater(10))).toEqual({ creditDays: 0, unusedMinor: 0 });
        expect(remainingAt(daysLater(40))).toEqual({ creditDays: 0, unusedMinor: 0 });
    });

    it('never exceeds the granted value, even before the birth instant', () => {
        expect(remainingAt(daysLater(-5))).toEqual({ creditDays: 10, unusedMinor: 1000 });
    });

    it('leaves nothing when no credit day was granted', () => {
        const result = computeRemainingCreditValue({
            granted,
            creditDays: 0,
            bornAt: start,
            now: start
        });
        expect(result).toEqual({ numerator: 0n, denominator: 1n });
    });

    it('splits a value at a change without creating or losing any of it', () => {
        const odd = { numerator: 1000003n, denominator: 7n };
        const kept = computeRemainingCreditValue({
            granted: odd,
            creditDays: 11,
            bornAt: start,
            now: daysLater(4)
        });
        // Exactly 7/11 of the value stays: compared by cross product, without rounding.
        expect(kept.numerator * odd.denominator * 11n).toBe(kept.denominator * odd.numerator * 7n);
    });
});
