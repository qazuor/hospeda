import { PaymentProviderError } from '../../provider/errors';
import { listMercadoPagoCharges } from './mercadopago-charges';
import { type MercadoPagoSend, providerError } from './mercadopago-http';

/**
 * Our own lookup, injected by the composition root (HOS-2748): the authorization id WE hold for
 * one of OUR references, or `null` when the reference is not one of ours or has no authorization.
 * The adapter never trusts it alone: the provider's charge records must list the charge too.
 */
export type AuthorizationForReference = (input: {
    readonly reference: string;
}) => Promise<string | null>;

/**
 * A warning the adapter raises for the composition root to log (HOS-2748). The context carries
 * provider and subscription ids only, never an email or any other personal data.
 */
export type MercadoPagoWarn = (input: {
    readonly message: string;
    readonly context: Readonly<Record<string, string>>;
}) => void;

/**
 * How long a payment linked to us only by its reference may keep deferring when our
 * authorization's charge records do not list it (HOS-2748): 24 hours from the payment's
 * `date_created`.
 *
 * Inside the window the record may still be being written (HOS-1968), so the read fails as
 * `incompleteRead` and the notice is redelivered. Past it the record is not coming: the most
 * likely cause is a subscription relinked to a new authorization that receives a late charge of
 * the old one. Deferring forever would redeliver the notice without end and fail every
 * `readCharge` caller (refunds, credited-payments check, lapsed-payment expiry) on that charge,
 * so past the window the payment reads unlinked, as it did before HOS-2748, and a warning is
 * raised for a human to look at.
 */
export const REFERENCE_LINK_DEFERRAL_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Sources 3 and 4 of a payment's authorization link (HOS-2748), tried only when the payment names
 * no authorization itself (sources 1 and 2, `readMercadoPagoAuthorizationLink`):
 *
 * 3. the payment's reference is one of ours and we hold an authorization for it
 *    (`authorizationForReference`); then
 * 4. that authorization's charge records (`/authorized_payments/search`) list this payment.
 *
 * Both must agree. A reference we do not know, or one we hold no authorization for, yields
 * `null`: the payment stays unlinked and is routed exactly as before (a one-time page purchase,
 * for one). A reference we DO hold whose records do not list the payment fails the read as
 * `UNAVAILABLE` with `incompleteRead` while the payment is younger than
 * `REFERENCE_LINK_DEFERRAL_WINDOW_MS` (the record may still be being written, HOS-1968): the
 * notice is answered `DEFERRED` and the provider delivers it again. Past that window it yields
 * `null` (the pre-HOS-2748 outcome) and raises a warning naming the payment and subscription.
 *
 * @param input.chargeId - The payment id being read
 * @param input.reference - The payment's own reference (`external_reference`)
 * @param input.paymentCreatedAt - The payment's `date_created` (ISO 8601)
 * @param input.now - The current instant, from the injected clock
 * @param input.authorizationForReference - Our lookup; absent, this source is not tried
 * @param input.warn - Where the past-the-window warning goes; absent, it is dropped
 * @returns The confirmed authorization id, or `null`
 */
export async function resolveMercadoPagoLinkByReference(input: {
    readonly chargeId: string;
    readonly reference: string | null;
    readonly paymentCreatedAt: string;
    readonly now: Date;
    readonly authorizationForReference: AuthorizationForReference | undefined;
    readonly warn?: MercadoPagoWarn;
    readonly send: MercadoPagoSend;
    readonly sleep?: (ms: number) => Promise<void>;
}): Promise<string | null> {
    if (input.authorizationForReference === undefined) return null;
    if (input.reference === null || input.reference.length === 0) return null;
    const candidate = await input.authorizationForReference({ reference: input.reference });
    if (candidate === null || candidate.length === 0) return null;
    const { chargeIds } = await listMercadoPagoCharges({
        authorizationId: candidate,
        send: input.send,
        ...(input.sleep ? { sleep: input.sleep } : {})
    });
    if (chargeIds.includes(input.chargeId)) return candidate;
    const ageMs = input.now.getTime() - new Date(input.paymentCreatedAt).getTime();
    if (ageMs < REFERENCE_LINK_DEFERRAL_WINDOW_MS)
        throw new PaymentProviderError({
            code: 'UNAVAILABLE',
            capability: 'read',
            message:
                'Mercado Pago payment names our reference but its authorization does not list it yet',
            incompleteRead: true
        });
    input.warn?.({
        message:
            'Mercado Pago payment names our reference but its authorization never listed it; read unlinked',
        context: {
            chargeId: input.chargeId,
            subscriptionId: input.reference,
            authorizationId: candidate
        }
    });
    return null;
}

/**
 * Cross-checks a link the payment names itself (sources 1 and 2) against our reference
 * (HOS-2748). When the payment's reference is one of ours and the authorization we hold for it
 * is a DIFFERENT one, the read fails closed exactly like sources 1 and 2 disagreeing
 * (`readMercadoPagoAuthorizationLink`). A reference that is not ours, has no authorization, or
 * no lookup wired leaves the payment's own link in place.
 *
 * @param input.link - The link sources 1 and 2 agreed on
 * @param input.reference - The payment's own reference (`external_reference`)
 * @param input.authorizationForReference - Our lookup; absent, nothing is checked
 */
export async function assertMercadoPagoLinkAgreesWithReference(input: {
    readonly link: string;
    readonly reference: string | null;
    readonly authorizationForReference: AuthorizationForReference | undefined;
}): Promise<void> {
    if (input.authorizationForReference === undefined) return;
    if (input.reference === null || input.reference.length === 0) return;
    const held = await input.authorizationForReference({ reference: input.reference });
    if (held === null || held.length === 0 || held === input.link) return;
    throw providerError(
        'UNAVAILABLE',
        'read',
        'Mercado Pago returned conflicting authorization links'
    );
}
