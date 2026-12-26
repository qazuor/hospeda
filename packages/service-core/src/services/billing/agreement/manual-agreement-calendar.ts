import { type BillingPeriodEndResult, billingPeriodEnd } from '../subscription/billing-period-end';

/** Resolve CARD period ends; MANUAL deliberately awaits the phase-four calendar (D29). */
export function agreementPeriodEnd(input: {
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly cycleMonths: number;
    readonly periodStart: Date;
}): BillingPeriodEndResult {
    if (input.paymentMethod === 'MANUAL')
        throw new Error('Manual agreement calendar is not implemented');
    return billingPeriodEnd({ periodStart: input.periodStart, everyMonths: input.cycleMonths });
}
