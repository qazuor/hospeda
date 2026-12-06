/**
 * Why Mercado Pago refused to create an authorization, read only from MEASURED answers
 * (HOS-2728). Each message here is a rule row of the fake's lists (`fake-lists.json`) with the
 * date and account it was measured on. A message that is not listed classifies as nothing, so
 * the caller falls back to a generic text and never tells the payer a cause the provider did
 * not state.
 */
import { type AuthorizationRefusal, PaymentProviderError } from '../../provider/errors';

/** One measured refusal message and what it means. */
export interface MeasuredAuthorizationRefusal {
    /** The rule row of `fake-lists.json` that records the measurement. */
    readonly rule: `RP${number}`;
    /** The `message` field of the provider's error body, exactly as measured. */
    readonly message: string;
    readonly refusal: AuthorizationRefusal;
}

/**
 * The closed list of measured refusal messages.
 *
 * RP21 (EX-75): `POST /preapproval` answers 400 with this message when the payer email does not
 * belong to an account the provider accepts as payer for this collector. Measured on staging
 * (sandbox credentials) on 2026-11-30 and 2026-12-06, where the payer was not a test user.
 */
export const MEASURED_AUTHORIZATION_REFUSALS: readonly MeasuredAuthorizationRefusal[] = [
    {
        rule: 'RP21',
        message: 'Both payer and collector must be real or test users',
        refusal: 'PAYER_EMAIL_NOT_ACCEPTED'
    }
];

/** Reads the `message` of an error body that is either parsed JSON or JSON kept as text. */
function messageOf(body: unknown): string | undefined {
    let value = body;
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value) as unknown;
        } catch {
            return undefined;
        }
    }
    if (typeof value !== 'object' || value === null || !('message' in value)) return undefined;
    return typeof value.message === 'string' ? value.message : undefined;
}

/**
 * Classifies a refused authorization creation from the provider's error body.
 *
 * @param input.body - The sanitized error body (`cause.body` of the adapter's error)
 * @returns The measured refusal, or `undefined` when the message is not a measured one
 */
export function classifyMercadoPagoAuthorizationRefusal(input: {
    readonly body: unknown;
}): AuthorizationRefusal | undefined {
    const message = messageOf(input.body);
    if (message === undefined) return undefined;
    return MEASURED_AUTHORIZATION_REFUSALS.find((measured) => measured.message === message)
        ?.refusal;
}

/**
 * Returns the error to throw for a failed `POST /preapproval`: the same error, with
 * `authorizationRefusal` set when it is a rejection whose body carries a measured message.
 *
 * @param input.error - What the response parsing threw
 * @returns The original value, or a copy of the rejection carrying its measured refusal
 */
export function withMeasuredAuthorizationRefusal(input: { readonly error: unknown }): unknown {
    const { error } = input;
    if (!(error instanceof PaymentProviderError) || error.code !== 'REJECTED') return error;
    const cause = error.cause;
    const body = typeof cause === 'object' && cause !== null && 'body' in cause ? cause.body : null;
    const authorizationRefusal = classifyMercadoPagoAuthorizationRefusal({ body });
    if (authorizationRefusal === undefined) return error;
    return new PaymentProviderError({
        code: error.code,
        capability: error.capability,
        message: error.message,
        cause,
        authorizationRefusal
    });
}
