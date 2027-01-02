import type { Clock } from '@repo/billing-verticals-contract';
import { getDb } from '@repo/db';
import type { Actor } from '../../../types/index.js';
import { assertAdminSubscriptionReadPermitted } from '../subscription/admin-subscription-read-authorization.js';
import { isOverdueCharge, isUpcomingCharge } from './charge-timing.js';
import { readCollectedMonth } from './collected-month.service.js';
import { parseInsightsMonth } from './insights-month.js';
import { readOpenAgreementInstallmentAmounts } from './price-agreements.js';
import { readSubscriberPopulation, type SubscriberCharge } from './subscriber-population.js';

function sumCharges(charges: readonly SubscriberCharge[]) {
    return {
        amountMinor: charges.reduce((sum, charge) => sum + (charge.amountMinor ?? 0), 0),
        count: charges.length,
        unpricedCount: charges.filter(({ amountMinor }) => amountMinor === null).length
    };
}

/** Reads collected, upcoming and overdue subscription amounts from one database snapshot. */
export async function readExpectedMonth(
    { actor }: { readonly actor: Actor },
    { clock }: { readonly clock: Clock }
) {
    assertAdminSubscriptionReadPermitted({ actor });
    const now = clock.now();
    const frozenClock = { now: () => now };
    const { monthLabel, nextMonthStart } = parseInsightsMonth({ now });
    const month = monthLabel.slice(0, 7);
    return getDb().transaction(
        async (executor) => {
            const collected = await readCollectedMonth(
                { actor, month, executor },
                { clock: frozenClock }
            );
            const population = await readSubscriberPopulation({ executor }, { clock: frozenClock });
            const running = population.rows.flatMap(({ charging }) => charging);
            const open = await readOpenAgreementInstallmentAmounts({
                charges: running,
                now,
                db: executor
            });
            const charges = running.map((charge) => {
                const amount = open.get(charge.subscriptionId);
                return amount === undefined ? charge : { ...charge, amountMinor: amount };
            });
            const collectedSubscriptionsMinor =
                collected.bySource.subscriptions +
                collected.bySource.manual +
                collected.bySource.agreements;
            const upcoming = sumCharges(
                charges.filter((charge) => isUpcomingCharge(charge, now, nextMonthStart))
            );
            const overdue = sumCharges(charges.filter((charge) => isOverdueCharge(charge, now)));
            return {
                month,
                collectedSubscriptionsMinor,
                upcoming,
                overdue,
                expectedMinor:
                    collectedSubscriptionsMinor + upcoming.amountMinor + overdue.amountMinor,
                withoutDateCount: charges.filter(({ nextChargeAt }) => nextChargeAt === null).length
            };
        },
        { isolationLevel: 'repeatable read', accessMode: 'read only' }
    );
}
