import { getLocalMonthWindow } from '@repo/utils';
import { composePromoSchedule, type ScheduledPromoDiscount } from '../promo/promo-composition.js';
import { billingPeriodEnd } from '../subscription/billing-period-end.js';

/** The recurrence and the discounts still available at projection time. */
export interface ProjectionPrice {
    readonly listAmountMinor: number;
    readonly everyMonths: number;
    readonly promos: readonly ScheduledPromoDiscount[];
    /** Amount of the first charge, when its period is already open at another price. */
    readonly firstAmountMinor?: number;
    /** The calendar of this subscription when it is not the monthly UTC one. */
    readonly periodEndOf?: (periodStart: Date) => Date;
}

/** One projected charge. Overdue charges keep their anchor but are booked this month. */
export interface ProjectedCharge {
    readonly chargeAt: Date;
    readonly month: string;
    readonly amountMinor: number;
}

/** Projects billing dates up to an exclusive limit, with one catch-up charge at most. */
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
    const periodEndOf =
        price.periodEndOf ??
        ((periodStart: Date) =>
            billingPeriodEnd({ periodStart, everyMonths: price.everyMonths }).periodEnd);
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
            charges.push({
                chargeAt,
                month: window.monthLabel.slice(0, 7),
                amountMinor:
                    charges.length === 0 ? (price.firstAmountMinor ?? amountMinor) : amountMinor
            });
        }
        chargeAt = periodEndOf(chargeAt);
    }
    return { charges, unpricedCount };
}
