import type { DrizzleClient } from '@repo/db';
import { parseInsightsMonth, readMoneyEventAdjustments } from '../../../../src/index.js';

/** The adjustments of the given payments only: files of one worker share their database. */
export async function adjustmentsOf(
    tx: DrizzleClient,
    ids: readonly string[],
    query: { readonly from?: Date; readonly to?: Date; readonly includeInternal?: boolean } = {}
) {
    const all = await readMoneyEventAdjustments({ ...query, executor: tx });
    return {
        refunds: all.refunds.filter((row) => ids.includes(row.eventId)),
        lostChargebacks: all.lostChargebacks.filter((row) => ids.includes(row.eventId))
    };
}

export async function adjustmentsIn(tx: DrizzleClient, month: string, ids: readonly string[]) {
    const { monthStart, nextMonthStart } = parseInsightsMonth({
        month,
        now: new Date('2026-04-20T15:00:00.000Z')
    });
    return adjustmentsOf(tx, ids, { from: monthStart, to: nextMonthStart });
}
