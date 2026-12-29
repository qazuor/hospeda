import { getLocalMonthWindow } from '@repo/utils';
import { composePromoSchedule, type ScheduledPromoDiscount } from '../promo/promo-composition.js';
import { billingPeriodEnd } from '../subscription/billing-period-end.js';

/** The recurrence and the discounts still available at projection time. */
export interface ProjectionPrice {
    readonly listAmountMinor: number;
    readonly everyMonths: number;
    readonly promos: readonly ScheduledPromoDiscount[];
}

/** One projected charge. Overdue charges keep their anchor but are booked this month. */
export interface ProjectedCharge {
    readonly chargeAt: Date;
    readonly month: string;
    readonly amountMinor: number;
}

/** Projects actual UTC billing dates up to an exclusive limit, with one catch-up charge at most. */
export function projectCharges({
    price,
    nextChargeAt,
    now,
    until
}: {
    readonly price: ProjectionPrice | null;
    readonly nextChargeAt: Date;
    readonly now: Date;
    readonly until: Date;
}): { readonly charges: readonly ProjectedCharge[]; readonly unpricedCount: number } {
    const inHorizon = nextChargeAt < until && now < until;
    const unpricedCount = Number(inHorizon && price === null);
    if (!inHorizon || price === null) return { charges: [], unpricedCount };

    const schedule = composePromoSchedule(price);
    const charges: ProjectedCharge[] = [];
    let chargeAt = nextChargeAt;
    let amountMinor = schedule.amountMinor;
    let step = 0;
    while (chargeAt < until) {
        if (charges.length === 0 || chargeAt >= now) {
            const next = schedule.later[step];
            if (next?.fromCharge === charges.length + 1) {
                amountMinor = next.amountMinor;
                step++;
            }
            const window = getLocalMonthWindow({ instant: chargeAt < now ? now : chargeAt });
            charges.push({ chargeAt, month: window.monthLabel.slice(0, 7), amountMinor });
        }
        chargeAt = billingPeriodEnd({
            periodStart: chargeAt,
            everyMonths: price.everyMonths
        }).periodEnd;
    }
    return { charges, unpricedCount };
}
