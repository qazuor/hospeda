/**
 * Why Mercado Pago refused to create an authorization, read only from MEASURED answers
 * (HOS-2728). Each answer here is a rule row of the fake's lists (`fake-lists.json`) with the
 * date and the credentials it was measured with. An answer that is not listed (another status,
 * another message, or credentials it was not measured with) classifies as nothing, so the caller
 * falls back to a generic text and never states a cause the provider did not give.
 */
import { type AuthorizationRefusal, PaymentProviderError } from '../../provider/errors';

/**
 * Which credentials the adapter runs with: Mercado Pago's test credentials (`sandbox`) or real
 * ones (`production`). The composition root sets it; omitted, it is `production`, the mode in
 * which no measured-in-sandbox meaning is assumed.
 */
export type MercadoPagoCredentialMode = 'sandbox' | 'production';

/** One measured refusal answer and what it means under each credential mode. */
export interface MeasuredAuthorizationRefusal {
    /** The rule row of `fake-lists.json` that records the measurement. */
    readonly rule: `RP${number}`;
    /** The HTTP status of the measured answer. */
    readonly status: number;
    /** The `message` field of the provider's error body, exactly as measured. */
    readonly message: string;
    /**
     * The `code` field of the provider's error body, when the answer carries one. A row with a
     * code matches on the code OR on the message (HOS-3021).
     */
    readonly code?: string;
    /** What the answer means with each credential mode. */
    readonly meaning: Readonly<Record<MercadoPagoCredentialMode, AuthorizationRefusal>>;
}

/**
 * The closed list of measured refusal answers.
 *
 * RP21 (EX-75): `POST /preapproval` answers 400 with this message. Measured only with TEST
 * credentials (staging, 2026-11-30 and 2026-12-06), where the payer was a real email and not a
 * test user: there it means the payer email is not accepted. With production credentials the
 * same message may mean the collector's own configuration, so there it only says nothing was
 * created, until a production measurement says more.
 *
 * RP22 (HOS-3021): `POST /preapproval` answers 400 `User bad request`. Measured with PRODUCTION
 * credentials on 2026-12-13 and 2026-12-14: the two probe emails containing `+` were refused
 * (one on a real Mercado Pago account, one without), and the probe emails without `+` were
 * accepted. The message is generic, so the `+` is the measured correlate, not a proven cause.
 * Under test credentials it was not measured with a known cause, so there it only says nothing
 * was created.
 *
 * RP23 (HOS-3021): `POST /preapproval` answers 400 `Payer is associated with a different site`
 * (`code: guest_site_mismatch`) when the payer email belongs to an account of another country.
 * Measured with production credentials on 2026-12-14; unmeasured under test credentials. It
 * matches on the code OR on the message.
 */
export const MEASURED_AUTHORIZATION_REFUSALS: readonly MeasuredAuthorizationRefusal[] = [
    {
        rule: 'RP21',
        status: 400,
        message: 'Both payer and collector must be real or test users',
        meaning: { sandbox: 'PAYER_EMAIL_NOT_ACCEPTED', production: 'NOT_CREATED' }
    },
    {
        rule: 'RP22',
        status: 400,
        message: 'User bad request',
        meaning: { sandbox: 'NOT_CREATED', production: 'PAYER_EMAIL_NOT_ACCEPTED' }
    },
    {
        rule: 'RP23',
        status: 400,
        message: 'Payer is associated with a different site',
        code: 'guest_site_mismatch',
        meaning: { sandbox: 'NOT_CREATED', production: 'PAYER_SITE_MISMATCH' }
    }
];

/** Reads one string field of an error body that is either parsed JSON or JSON kept as text. */
function fieldOf(body: unknown, field: 'message' | 'code'): string | undefined {
    let value = body;
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value) as unknown;
        } catch {
            return undefined;
        }
    }
    if (typeof value !== 'object' || value === null || !(field in value)) return undefined;
    const found = (value as Record<string, unknown>)[field];
    return typeof found === 'string' ? found : undefined;
}

/**
 * Classifies a refused authorization creation from the provider's answer.
 *
 * @param input.status - The HTTP status of the answer
 * @param input.body - The sanitized error body (`cause.body` of the adapter's error)
 * @param input.credentialMode - The credentials the adapter runs with
 * @returns `{ refusal }`, where `refusal` is undefined unless status and message are measured
 */
export function classifyMercadoPagoAuthorizationRefusal(input: {
    readonly status: unknown;
    readonly body: unknown;
    readonly credentialMode: MercadoPagoCredentialMode;
}): { readonly refusal: AuthorizationRefusal | undefined } {
    const message = fieldOf(input.body, 'message');
    const code = fieldOf(input.body, 'code');
    const measured = MEASURED_AUTHORIZATION_REFUSALS.find(
        (candidate) =>
            candidate.status === input.status &&
            (candidate.message === message ||
                (candidate.code !== undefined && candidate.code === code))
    );
    return { refusal: measured?.meaning[input.credentialMode] };
}

/**
 * Returns the error to throw for a failed `POST /preapproval`: the same error, with
 * `authorizationRefusal` set when it is a rejection whose answer is a measured one.
 *
 * @param input.error - What the response parsing threw
 * @param input.credentialMode - The credentials the adapter runs with
 * @returns The original value, or a copy of the rejection carrying its measured refusal
 */
export function withMeasuredAuthorizationRefusal(input: {
    readonly error: unknown;
    readonly credentialMode: MercadoPagoCredentialMode;
}): unknown {
    const { error } = input;
    if (!(error instanceof PaymentProviderError) || error.code !== 'REJECTED') return error;
    const cause = error.cause;
    const answer = typeof cause === 'object' && cause !== null ? cause : {};
    const { refusal } = classifyMercadoPagoAuthorizationRefusal({
        status: 'status' in answer ? answer.status : undefined,
        body: 'body' in answer ? answer.body : undefined,
        credentialMode: input.credentialMode
    });
    if (refusal === undefined) return error;
    return new PaymentProviderError({
        code: error.code,
        capability: error.capability,
        message: error.message,
        cause,
        authorizationRefusal: refusal
    });
}
