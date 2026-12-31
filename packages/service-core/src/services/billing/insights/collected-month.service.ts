import type { Clock } from '@repo/billing-verticals-contract';
import { and, type DrizzleClient, eq, getDb, sql } from '@repo/db';
import type { Actor } from '../../../types/index.js';
import { assertAdminSubscriptionReadPermitted } from '../subscription/admin-subscription-read-authorization.js';
import { parseInsightsMonth } from './insights-month.js';
import {
    moneyEventsQuery,
    openChargebackForEvent,
    readMoneyEventAdjustments
} from './money-events.js';
import { resolveManualPaymentAmounts } from './resolve-manual-payment-amounts.js';

const EMPTY_TOTAL = 0;

function integer(value: string | number | null): number {
    const result = Number(value ?? 0);
    if (!Number.isSafeInteger(result))
        throw new RangeError('Collected amount exceeds safe integer range');
    return result;
}

/** Reads accredited cash and executed adjustments in a market month, with review totals separate. */
export async function readCollectedMonth(
    {
        actor,
        month,
        executor
    }: { readonly actor: Actor; readonly month: string; readonly executor?: DrizzleClient },
    { clock }: { readonly clock: Clock }
) {
    assertAdminSubscriptionReadPermitted({ actor });
    const { monthStart: from, nextMonthStart: to } = parseInsightsMonth({
        month,
        now: clock.now()
    });
    const db = executor ?? getDb();
    const events = moneyEventsQuery();
    const inMonth = sql`${events.creditedAt} >= ${from.toISOString()} AND ${events.creditedAt} < ${to.toISOString()}`;
    const source = sql<string>`CASE WHEN ${events.source} = 'MANUAL' THEN 'manual' WHEN ${events.addonInstanceId} IS NULL THEN 'subscriptions' ELSE 'oneTimeAddons' END`;
    const rows = await db
        .select({
            bucket: events.bucket,
            source,
            amount: sql<string | null>`sum(${events.amountMinor})`,
            count: sql<string>`count(*)`,
            missing: sql<string>`count(*) FILTER (WHERE ${events.amountMinor} IS NULL)`
        })
        .from(events)
        .where(
            sql`${events.bucket} = 'UNDATED' OR (${events.bucket} IN ('CREDITED', 'IN_REVIEW') AND ${inMonth})`
        )
        .groupBy(events.bucket, source);
    const manual = await db
        .select({ id: events.id })
        .from(events)
        .where(and(eq(events.source, 'MANUAL'), eq(events.bucket, 'CREDITED'), inMonth));
    const amounts = await resolveManualPaymentAmounts({
        manualPaymentIds: manual.map(({ id }) => id),
        executor: db
    });
    const bySource = { subscriptions: 0, manual: 0, oneTimeAddons: 0 };
    const inReview = { knownMinor: 0, count: 0, withoutAmountCount: EMPTY_TOTAL };
    const undated = { amountMinor: EMPTY_TOTAL, count: 0 };
    let payments = 0;
    let withoutAmountCount = EMPTY_TOTAL;
    for (const row of rows) {
        const amount = integer(row.amount);
        const count = integer(row.count);
        const missing = integer(row.missing);
        if (row.bucket === 'CREDITED') {
            payments += count;
            if (row.source === 'subscriptions' || row.source === 'oneTimeAddons') {
                bySource[row.source] = amount;
                withoutAmountCount += missing;
            }
        } else if (row.bucket === 'IN_REVIEW') {
            inReview.knownMinor = integer(inReview.knownMinor + amount);
            inReview.count += count;
            inReview.withoutAmountCount += missing;
        } else {
            undated.amountMinor = integer(undated.amountMinor + amount);
            undated.count += count;
        }
    }
    for (const { id } of manual) {
        const amount = amounts.get(id);
        if (amount?.kind === 'KNOWN')
            bySource.manual = integer(bySource.manual + amount.amountMinor);
        else withoutAmountCount++;
    }
    const adjustments = await readMoneyEventAdjustments({ from, to, executor: db });
    const refundsMinor = adjustments.refunds.reduce(
        (total, row) => integer(total + row.amountMinor),
        0
    );
    const chargebacksLostMinor = adjustments.lostChargebacks.reduce(
        (total, row) => integer(total + row.amountMinor),
        0
    );
    const [disputed] = await db
        .select({ amount: sql<string | null>`sum(${events.amountMinor})` })
        .from(events)
        .where(
            and(
                eq(events.source, 'PROVIDER'),
                eq(events.bucket, 'CREDITED'),
                openChargebackForEvent({ db, eventId: events.id })
            )
        );
    const grossMinor = integer(bySource.subscriptions + bySource.manual + bySource.oneTimeAddons);
    return {
        month,
        grossMinor,
        bySource,
        refundsMinor,
        chargebacksLostMinor,
        netMinor: integer(grossMinor - refundsMinor - chargebacksLostMinor),
        payments,
        withoutAmountCount,
        approximateRefunds: adjustments.refunds.filter((row) => row.approximate).length,
        inReview,
        undated,
        disputedMinor: integer(disputed?.amount ?? null)
    };
}
