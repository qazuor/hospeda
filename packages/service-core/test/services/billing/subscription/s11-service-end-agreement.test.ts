import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeS11ServiceEnd } from '../../../../src/services/billing/subscription/s11-service-end.ts';

const calendarEnd = new Date('2027-05-01T03:00:00Z');
const agreementPeriodEnd = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/services/billing/agreement/manual-agreement-calendar.ts', () => ({
    agreementPeriodEnd
}));
afterEach(() => vi.clearAllMocks());

const now = new Date('2027-03-25T12:00:00Z');
const periodStart = new Date('2027-03-20T12:00:00Z');

describe('computeS11ServiceEnd of an agreement (HOS-3568)', () => {
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('ends a %s period where the agreement calendar says', (method) => {
        agreementPeriodEnd.mockReturnValue({ periodEnd: calendarEnd });
        expect(
            computeS11ServiceEnd({
                now,
                paidPeriodStart: periodStart,
                everyMonths: 1,
                creditEndsAt: null,
                agreementPaymentMethod: method
            })
        ).toEqual({ serviceEndsAt: calendarEnd, basis: 'PAID_PERIOD' });
        expect(agreementPeriodEnd).toHaveBeenCalledWith({
            paymentMethod: method,
            cycleMonths: 1,
            periodStart
        });
    });

    it('never asks the agreement calendar about an ordinary subscription', () => {
        expect(
            computeS11ServiceEnd({
                now,
                paidPeriodStart: periodStart,
                everyMonths: 1,
                creditEndsAt: null
            }).serviceEndsAt
        ).toEqual(new Date('2027-04-20T12:00:00Z'));
        expect(agreementPeriodEnd).not.toHaveBeenCalled();
    });
});
