import type { Clock } from '@repo/billing-verticals-contract';
import { type DrizzleClient, getDb } from '@repo/db';
import { getLocalMonthWindow } from '@repo/utils';
import type { Actor } from '../../../types/index.js';
import { agreementPeriodEnd } from '../agreement/manual-agreement-calendar.js';
import { assertAdminSubscriptionReadPermitted } from '../subscription/admin-subscription-read-authorization.js';
import { projectCharges } from './charge-projection.js';
import { readOpenAgreementInstallmentAmounts } from './price-agreements.js';
import { priceSubscriptions } from './price-subscriptions.js';
import { readMoneySubscriptions } from './read-money-subscriptions.js';

const PROJECTION_MONTHS = 6;
const EMPTY_TOTAL = 0;

/** Projects six local months and reports eligible subscriptions without a next charge date. */
export async function readChargeProjection(
    { actor, executor }: { readonly actor: Actor; readonly executor?: DrizzleClient },
    { clock }: { readonly clock: Clock }
) {
    assertAdminSubscriptionReadPermitted({ actor });
    const now = clock.now();
    const months = new Map<string, { month: string; amountMinor: number; charges: number }>();
    let until = now;
    for (let index = 0; index < PROJECTION_MONTHS; index++) {
        const window = getLocalMonthWindow({ instant: until });
        const month = window.monthLabel.slice(0, 7);
        months.set(month, { month, amountMinor: EMPTY_TOTAL, charges: 0 });
        until = window.nextMonthStart;
    }
    const population = await readMoneySubscriptions({
        statuses: ['ACTIVE', 'GRACE_PERIOD'],
        executor
    });
    const prices = await priceSubscriptions({ rows: population, executor });
    // A child of an agreement is never charged: no date of its own is not a missing date.
    const chargeable = population.filter(({ id }) => prices.get(id)?.kind !== 'INCLUDED');
    const unscheduledCount = chargeable.filter(({ nextChargeAt }) => nextChargeAt === null).length;
    const rows = chargeable.flatMap((row) =>
        row.nextChargeAt && row.nextChargeAt < until
            ? [{ ...row, nextChargeAt: row.nextChargeAt }]
            : []
    );
    const open = await readOpenAgreementInstallmentAmounts({
        charges: rows.map(({ id, nextChargeAt }) => ({ subscriptionId: id, nextChargeAt })),
        now,
        db: executor ?? getDb()
    });
    let unpricedCount = EMPTY_TOTAL;
    for (const row of rows) {
        const priced = prices.get(row.id);
        const firstAmountMinor = open.get(row.id);
        // A MANUAL agreement is charged on its own calendar: the 1st of the market month.
        const manualAgreement = row.class === 'ACUERDO' && row.paymentMethod === 'MANUAL';
        const price =
            priced?.kind === 'PRICED' && firstAmountMinor !== null
                ? {
                      listAmountMinor: priced.listAmountMinor,
                      everyMonths: priced.everyMonths,
                      promos: priced.promos.map((promo) => ({
                          ...promo,
                          charges: promo.remainingCharges
                      })),
                      firstAmountMinor,
                      periodEndOf: manualAgreement
                          ? (periodStart: Date) =>
                                agreementPeriodEnd({
                                    paymentMethod: 'MANUAL',
                                    cycleMonths: priced.everyMonths,
                                    periodStart
                                }).periodEnd
                          : undefined
                  }
                : null;
        const projected = projectCharges({ price, nextChargeAt: row.nextChargeAt, now, until });
        unpricedCount += projected.unpricedCount;
        for (const charge of projected.charges) {
            const month = months.get(charge.month);
            if (!month) throw new Error('Projected charge outside its horizon');
            const amount = month.amountMinor + charge.amountMinor;
            if (!Number.isSafeInteger(amount))
                throw new RangeError('Projected amount exceeds safe integer range');
            month.amountMinor = amount;
            month.charges++;
        }
    }
    return { months: [...months.values()], unpricedCount, unscheduledCount };
}
