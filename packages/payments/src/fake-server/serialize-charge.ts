import type { ChargeSnapshot } from '../provider/payment-provider';

/**
 * Serializes a domain charge read into the Mercado Pago payments API shape.
 *
 * With `linkHidden` (lie M15, HOS-2748, measured 2026-12-01), the payment is a first charge
 * that names no preapproval: `metadata: {}`, no `point_of_interaction`, `operation_type:
 * regular_payment`. Only its `external_reference` and the preapproval's authorized payments tie it.
 */
export function serializeCharge({
    snapshot,
    linkHidden = false
}: {
    readonly snapshot: ChargeSnapshot;
    readonly linkHidden?: boolean;
}): Readonly<Record<string, unknown>> {
    if (linkHidden && snapshot.authorizationId !== null) {
        const { point_of_interaction: _hidden, ...rest } = serializeCharge({ snapshot });
        return { ...rest, metadata: {}, operation_type: 'regular_payment' };
    }
    return {
        id: snapshot.chargeId,
        date_created: snapshot.createdAt,
        external_reference: snapshot.reference,
        status: wireStatus({ snapshot }),
        status_detail: snapshot.declineReason,
        transaction_amount: snapshot.amount.amountMinor / 100,
        currency_id: snapshot.amount.currency,
        transaction_amount_refunded: snapshot.refundedAmount.amountMinor / 100,
        refunds: snapshot.refunds.map((r) => ({
            id: r.refundId,
            amount: r.amount.amountMinor / 100,
            status: r.accredited ? 'approved' : r.rejected ? 'rejected' : 'in_process'
        })),
        metadata: {},
        point_of_interaction:
            snapshot.authorizationId === null
                ? { type: 'UNSPECIFIED' }
                : {
                      type: 'SUBSCRIPTIONS',
                      transaction_data: { subscription_id: snapshot.authorizationId }
                  }
    };
}

/** A disputed charge reads `charged_back`, a wholly refunded one `refunded` (RC-8, branch 1). */
function wireStatus({ snapshot }: { readonly snapshot: ChargeSnapshot }): string {
    if (snapshot.chargedBack) return 'charged_back';
    const { amountMinor } = snapshot.amount;
    if (
        snapshot.status === 'approved' &&
        amountMinor > 0 &&
        snapshot.refundedAmount.amountMinor === amountMinor
    ) {
        return 'refunded';
    }
    return snapshot.status;
}
