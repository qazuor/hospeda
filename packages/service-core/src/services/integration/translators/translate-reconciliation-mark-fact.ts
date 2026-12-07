import { IntegrationFactUndecidedError } from '../integration-relay.errors';
import type { IntegrationEventDraft, IntegrationTranslator } from '../integration-translator.types';
import {
    CHARGEBACK_REASON,
    chargebackPaymentKey,
    chargebackRefundedDraft,
    chargebackReversedDraft
} from './chargeback-drafts';
import { factDate, factString } from './fact-values';
import type { IntegrationPaymentRef } from './integration-billing-read-port';
import type { IntegrationReadPort } from './integration-read-port';

/** The outcome that gives the money back to Hospeda (D-6). */
const REVERSED = 'REVERSED';

/** A mark with no payment to name: its amount is unknown, so nothing can be emitted. */
function withoutPayment(markId: string): IntegrationFactUndecidedError {
    return new IntegrationFactUndecidedError({
        code: 'CHARGEBACK_WITHOUT_PAYMENT',
        detail: `mark ${markId}`
    });
}

/**
 * The payment a one-time addon chargeback names only in the mark's opening event, when
 * it is not also hung on the mark (`markAddonPaymentChargeback` hangs none, HOS-2391).
 * Null for a subscription mark: those always hang their payment.
 */
async function openedOnlyPayment(input: {
    readonly read: IntegrationReadPort;
    readonly markId: string;
    readonly onAddonInstance: boolean;
    readonly hung: readonly IntegrationPaymentRef[];
}): Promise<IntegrationPaymentRef | null> {
    if (!input.onAddonInstance) return null;
    const opened = await input.read.readMarkOpenedPayment({ markId: input.markId });
    if (!opened) return null;
    const key = chargebackPaymentKey(opened);
    return input.hung.some((payment) => chargebackPaymentKey(payment) === key) ? null : opened;
}

/**
 * Translates a `reconciliation_mark` fact (HOS-2780 D-6, spec 7.3, 7.13; contract v1
 * event 11 and addendum event 13). Only `CONTRACARGO` marks produce events, and every
 * event names ONE charged-back payment of the mark (owner decision, 2026-12-05).
 *
 * - INSERT of a `CONTRACARGO` mark: nothing for the payments hung on it. Each hung
 *   payment is one `reconciliation_mark_payment` INSERT, and that fact emits its
 *   `payment.refunded` (`translateReconciliationMarkPaymentFact`), which also covers a
 *   second chargeback ACCUMULATED on the open mark. The one exception is a one-time
 *   addon chargeback (`markAddonPaymentChargeback`, HOS-2391): it hangs no payment and
 *   names it only in the opening event, so this INSERT emits that payment's
 *   `payment.refunded` (`kind: 'chargeback'`) at `placed_at`. A mark with neither a
 *   hung nor a named payment is refused as `CHARGEBACK_WITHOUT_PAYMENT`.
 * - `chargeback_outcome` becomes `REVERSED` → one `payment.chargeback_reversed` per
 *   payment of the mark (the hung ones, plus the opening event's for an addon mark),
 *   at `lifted_at` (the lift writes both in one UPDATE). The mark is lifted, so no
 *   payment can hang on it any more: the set is final. `UPHELD` emits nothing. A
 *   reversal fact without `lifted_at` is refused
 *   (`CHARGEBACK_REVERSAL_WITHOUT_LIFT_INSTANT`), never dated with the capture instant.
 *
 * The payment's fields resolve as for refunds (`readRefundedPayment`, spec 7.13): no
 * covered period → `creditId` and `sequence` null; a one-time addon instance → no
 * subscription either, the subject is the instance owner; a `LAPIDA` stays refused.
 */
export const translateReconciliationMarkFact: IntegrationTranslator<IntegrationReadPort> = async ({
    fact,
    read
}) => {
    if (factString({ row: fact.new, column: 'reason' }) !== CHARGEBACK_REASON) return [];
    const markId = fact.rowId;
    const onAddonInstance = factString({ row: fact.new, column: 'addon_instance_id' }) !== null;

    if (fact.op === 'INSERT') {
        const placedAt = factDate({ row: fact.new, column: 'placed_at' });
        if (placedAt === null || !onAddonInstance) return [];
        const hung = await read.readMarkPayments({ markId });
        const opened = await openedOnlyPayment({ read, markId, onAddonInstance, hung });
        if (opened) {
            return [
                await chargebackRefundedDraft({
                    read,
                    markId,
                    payment: opened,
                    executedAt: placedAt,
                    asOfFactId: fact.id
                })
            ];
        }
        if (hung.length === 0) throw withoutPayment(markId);
        return [];
    }

    const reversedNow =
        factString({ row: fact.new, column: 'chargeback_outcome' }) === REVERSED &&
        factString({ row: fact.old, column: 'chargeback_outcome' }) !== REVERSED;
    if (!reversedNow) return [];
    const hung = await read.readMarkPayments({ markId });
    const opened = await openedOnlyPayment({ read, markId, onAddonInstance, hung });
    const payments = opened ? [...hung, opened] : hung;
    if (payments.length === 0) throw withoutPayment(markId);

    // `lifted_at` is written in the same UPDATE as the outcome (every lift path), so a
    // reversal without it is refused rather than dated with the capture instant: the
    // backfill could not rebuild that date from the row.
    const reversedAt = factDate({ row: fact.new, column: 'lifted_at' });
    if (reversedAt === null) {
        throw new IntegrationFactUndecidedError({
            code: 'CHARGEBACK_REVERSAL_WITHOUT_LIFT_INSTANT',
            detail: `mark ${markId}`
        });
    }
    const drafts: IntegrationEventDraft[] = [];
    for (const payment of payments) {
        drafts.push(
            await chargebackReversedDraft({
                read,
                markId,
                payment,
                reversedAt,
                asOfFactId: fact.id
            })
        );
    }
    return drafts;
};
