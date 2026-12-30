import { and, type DrizzleClient, desc, eq, getDb, inArray } from '@repo/db';
import { moneyEventsQuery } from './money-events.js';
import { resolveManualPaymentAmounts } from './resolve-manual-payment-amounts.js';

/** Latest credited payment per requested subscription, using the common event classification. */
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
                      and(
                          inArray(events.subscriptionId, [...subscriptionIds]),
                          eq(events.bucket, 'CREDITED')
                      )
                  )
                  .orderBy(events.subscriptionId, desc(events.creditedAt), desc(events.id));
    const manual = await resolveManualPaymentAmounts({
        manualPaymentIds: rows.filter((row) => row.source === 'MANUAL').map((row) => row.id),
        executor
    });
    return new Map(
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
}
