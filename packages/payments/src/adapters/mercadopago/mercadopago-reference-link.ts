import { PaymentProviderError } from '../../provider/errors';
import { listMercadoPagoCharges } from './mercadopago-charges';
import type { MercadoPagoSend } from './mercadopago-http';

/**
 * Our own lookup, injected by the composition root (HOS-2748): the authorization id WE hold for
 * one of OUR references, or `null` when the reference is not one of ours or has no authorization.
 * The adapter never trusts it alone: the provider's charge records must list the charge too.
 */
export type AuthorizationForReference = (input: {
    readonly reference: string;
}) => Promise<string | null>;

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
 * `UNAVAILABLE` with `incompleteRead` (the record may still be being written, HOS-1968): the notice
 * is answered `DEFERRED` and the provider delivers it again, instead
 * of the charge being dropped as unknown or credited to an authorization that does not own it.
 *
 * @param input.chargeId - The payment id being read
 * @param input.reference - The payment's own reference (`external_reference`)
 * @param input.authorizationForReference - Our lookup; absent, this source is not tried
 * @returns The confirmed authorization id, or `null`
 */
export async function resolveMercadoPagoLinkByReference(input: {
    readonly chargeId: string;
    readonly reference: string | null;
    readonly authorizationForReference: AuthorizationForReference | undefined;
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
    throw new PaymentProviderError({
        code: 'UNAVAILABLE',
        capability: 'read',
        message:
            'Mercado Pago payment names our reference but its authorization does not list it yet',
        incompleteRead: true
    });
}
