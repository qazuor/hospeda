import type { AgreementsMineResponse } from '@repo/schemas';

/** One protected agreement summary, already validated by the API client. */
export type AgreedPlanEntry = AgreementsMineResponse['agreements'][number];

/** Presentation state; pending prices never replace the current price. */
export type AgreedPlanView =
    | 'OFFERED'
    | 'OFFERED_BLOCKED'
    | 'CHECKOUT_PENDING'
    | 'MANUAL_PAYMENT_DUE'
    | 'MANUAL_OFFER_EXPIRED'
    | 'OFFER_EXPIRED'
    | 'ACTIVE'
    | 'GRACE_PERIOD'
    | 'SUSPENDED'
    | 'CANCEL_SCHEDULED'
    | 'WAITING_FOR_TITLES'
    | 'CLOSING';

/** Resolve the card without interpreting a normal manual collection window as delinquency. */
export function resolveAgreedPlanView(entry: AgreedPlanEntry): AgreedPlanView {
    const manual = entry.version.paymentMethod === 'MANUAL';
    if (entry.responseState === 'CLOSING') return 'CLOSING';
    if (entry.status === 'OFFERED') {
        if (manual) {
            if (entry.openInstallment)
                // A later blocker closes the payment door: the signed link answers BLOCKED too.
                return entry.responseState === 'WAITING_FOR_TITLES'
                    ? 'WAITING_FOR_TITLES'
                    : 'MANUAL_PAYMENT_DUE';
            // Waiting is not a lapsed installment: there was never anything to pay.
            return entry.responseState === 'WAITING_FOR_TITLES' && !entry.installmentLapsed
                ? 'WAITING_FOR_TITLES'
                : 'MANUAL_OFFER_EXPIRED';
        }
        if (entry.responseState === 'EXPIRED') return 'OFFER_EXPIRED';
        if (entry.authorize?.allowed === false) return 'OFFERED_BLOCKED';
        return entry.payer?.checkoutPending ? 'CHECKOUT_PENDING' : 'OFFERED';
    }
    if (entry.payer?.status === 'CANCEL_SCHEDULED') return 'CANCEL_SCHEDULED';
    if (entry.payer?.status === 'SUSPENDED') return 'SUSPENDED';
    if (manual) return entry.openInstallment ? 'MANUAL_PAYMENT_DUE' : 'ACTIVE';
    return entry.payer?.status === 'GRACE_PERIOD' ? 'GRACE_PERIOD' : 'ACTIVE';
}
