import {
    and,
    type DrizzleClient,
    desc,
    eq,
    getDb,
    inArray,
    isNotNull,
    subscriptions
} from '@repo/db';
import { moneyEventsQuery } from './money-events.js';
import { resolveManualPaymentAmounts } from './resolve-manual-payment-amounts.js';

/** The payer of each requested agreement child: it is the payer that is charged. */
async function readPayers(input: {
    readonly subscriptionIds: readonly string[];
    readonly executor: DrizzleClient;
}): Promise<ReadonlyMap<string, string>> {
    if (input.subscriptionIds.length === 0) return new Map();
    const rows = await input.executor
        .select({ id: subscriptions.id, payerId: subscriptions.payerSubscriptionId })
        .from(subscriptions)
        .where(
            and(
                inArray(subscriptions.id, [...input.subscriptionIds]),
                isNotNull(subscriptions.payerSubscriptionId)
            )
        );
    return new Map(rows.flatMap(({ id, payerId }) => (payerId ? [[id, payerId] as const] : [])));
}

/**
 * Latest credited payment per requested subscription, using the common event classification. An
 * agreement child answers with its payer's charge: it is for display, never to be added up.
 */
export async function readLastCreditedCharges({
    subscriptionIds,
    includeInternal,
    executor = getDb()
}: {
    readonly subscriptionIds: readonly string[];
    readonly includeInternal?: boolean;
    readonly executor?: DrizzleClient;
}) {
    const events = moneyEventsQuery({ includeInternal });
    const payers = await readPayers({ subscriptionIds, executor });
    const chargedIds = [...new Set(subscriptionIds.map((id) => payers.get(id) ?? id))];
    const rows =
        subscriptionIds.length === 0
            ? []
            : await executor
                  .selectDistinctOn([events.subscriptionId], {
                      subscriptionId: events.subscriptionId,
                      id: events.id,
                      at: events.creditedAt,
                      amountMinor: events.amountMinor,
                      source: events.source
                  })
                  .from(events)
                  .where(
                      and(inArray(events.subscriptionId, chargedIds), eq(events.bucket, 'CREDITED'))
                  )
                  .orderBy(events.subscriptionId, desc(events.creditedAt), desc(events.id));
    const manual = await resolveManualPaymentAmounts({
        manualPaymentIds: rows.filter((row) => row.source === 'MANUAL').map((row) => row.id),
        executor
    });
    const byCharged = new Map(
        rows.flatMap(({ subscriptionId, id, at, amountMinor, source }) => {
            if (!subscriptionId || !at) return [];
            const value = manual.get(id);
            return [
                [
                    subscriptionId,
                    {
                        at,
                        source,
                        amountMinor:
                            source === 'PROVIDER'
                                ? amountMinor
                                : value?.kind === 'KNOWN'
                                  ? value.amountMinor
                                  : null
                    }
                ] as const
            ];
        })
    );
    return new Map(
        subscriptionIds.flatMap((id) => {
            const charge = byCharged.get(payers.get(id) ?? id);
            return charge ? [[id, charge] as const] : [];
        })
    );
}
