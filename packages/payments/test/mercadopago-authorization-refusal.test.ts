/**
 * HOS-2728: a refused authorization creation carries a cause only when the provider's answer is
 * one we MEASURED (RP21). Anything else stays unclassified, so nothing tells the payer a cause
 * the provider did not state.
 */
import { createAdjustableClock } from '@repo/test-clock';
import { describe, expect, it } from 'vitest';
import {
    classifyMercadoPagoAuthorizationRefusal,
    MEASURED_AUTHORIZATION_REFUSALS
} from '../src/adapters/mercadopago/mercadopago-authorization-refusal';
import { MercadoPagoPaymentProvider } from '../src/adapters/mercadopago/mercadopago-payment-provider';
import { FAKE_RULES } from '../src/fake';
import { PaymentProviderError } from '../src/provider/errors';

const clock = createAdjustableClock({ start: new Date('2026-12-06T12:00:00.000Z') });
const authorizeInput = {
    reference: '976f2c54-0000-4000-8000-000000000001',
    amount: { amountMinor: 1800000, currency: 'ARS' as const },
    cadence: { everyMonths: 1 },
    reason: 'Plan',
    returnUrl: 'https://example.test/back',
    payerEmail: 'payer@example.test'
};

/** The body measured on staging (sandbox) on 2026-11-30 and again on 2026-12-06. */
const MEASURED_BODY = {
    message: 'Both payer and collector must be real or test users',
    status: 400
};

function adapterAnswering(
    status: number,
    body: string,
    credentialMode: 'sandbox' | 'production' | null = 'sandbox'
) {
    return new MercadoPagoPaymentProvider({
        clock,
        accessToken: 'unit-test-token',
        fetch: async () => new Response(body, { status }),
        ...(credentialMode ? { credentialMode } : {})
    });
}

async function refusalOf(
    status: number,
    body: string,
    credentialMode?: 'sandbox' | 'production'
): Promise<PaymentProviderError> {
    try {
        await adapterAnswering(status, body, credentialMode ?? 'sandbox').authorize(authorizeInput);
    } catch (error) {
        if (error instanceof PaymentProviderError) return error;
        throw error;
    }
    throw new Error('Expected a PaymentProviderError');
}

describe('TEST:2728:1 authorize classifies only measured refusals', () => {
    it('marks the measured 400 as PAYER_EMAIL_NOT_ACCEPTED with test credentials, keeping the rest', async () => {
        // Act
        const error = await refusalOf(400, JSON.stringify(MEASURED_BODY));

        // Assert
        expect(error.code).toBe('REJECTED');
        expect(error.capability).toBe('authorize');
        expect(error.authorizationRefusal).toBe('PAYER_EMAIL_NOT_ACCEPTED');
        expect(error.transient).toBeUndefined();
        expect(error.cause).toEqual({ status: 400, body: MEASURED_BODY });
    });

    it('says only NOT_CREATED for the same answer with production credentials', async () => {
        // Act
        const error = await refusalOf(400, JSON.stringify(MEASURED_BODY), 'production');

        // Assert: the email meaning was measured only in sandbox
        expect(error.code).toBe('REJECTED');
        expect(error.authorizationRefusal).toBe('NOT_CREATED');
    });

    it('defaults to production credentials when the mode is not given', async () => {
        // Arrange
        const adapter = adapterAnswering(400, JSON.stringify(MEASURED_BODY), null);

        // Act
        const error = await adapter.authorize(authorizeInput).catch((caught: unknown) => caught);

        // Assert
        expect((error as PaymentProviderError).authorizationRefusal).toBe('NOT_CREATED');
    });

    it('does not classify the measured message on another 4xx, such as 409', async () => {
        // Act
        const error = await refusalOf(409, JSON.stringify(MEASURED_BODY));

        // Assert
        expect(error.code).toBe('REJECTED');
        expect(error.authorizationRefusal).toBeUndefined();
    });

    it('leaves an unmeasured 400 message unclassified', async () => {
        // Act
        const error = await refusalOf(
            400,
            JSON.stringify({ message: 'Invalid users involved', status: 400 })
        );

        // Assert
        expect(error.code).toBe('REJECTED');
        expect(error.authorizationRefusal).toBeUndefined();
    });

    it('does not classify the measured message on a status that is not a rejection', async () => {
        // Act
        const error = await refusalOf(500, JSON.stringify(MEASURED_BODY));

        // Assert
        expect(error.code).toBe('UNAVAILABLE');
        expect(error.authorizationRefusal).toBeUndefined();
    });

    it('leaves a successful creation untouched', async () => {
        // Arrange
        const adapter = adapterAnswering(
            201,
            JSON.stringify({ id: 'pre-1', init_point: 'https://www.mercadopago.com.ar/x' })
        );

        // Act
        const created = await adapter.authorize(authorizeInput);

        // Assert
        expect(created.authorizationId).toBe('pre-1');
    });
});

describe('TEST:2728:2 the classifier matches the measured message exactly', () => {
    it('reads the message from a parsed body or from a body kept as JSON text', () => {
        for (const body of [MEASURED_BODY, JSON.stringify(MEASURED_BODY)]) {
            expect(
                classifyMercadoPagoAuthorizationRefusal({
                    status: 400,
                    body,
                    credentialMode: 'sandbox'
                })
            ).toEqual({ refusal: 'PAYER_EMAIL_NOT_ACCEPTED' });
        }
    });

    it('answers nothing for a near miss, a missing message or a non-object body', () => {
        for (const body of [
            { message: 'both payer and collector must be real or test users' },
            { message: `${MEASURED_BODY.message}.` },
            { error: 'bad_request' },
            'not json',
            null,
            undefined,
            42
        ]) {
            expect(
                classifyMercadoPagoAuthorizationRefusal({
                    status: 400,
                    body,
                    credentialMode: 'sandbox'
                })
            ).toEqual({ refusal: undefined });
        }
    });

    it('names a rule row of the fake lists for every measured message', () => {
        const ruleIds = FAKE_RULES.map((rule) => rule.id);
        for (const measured of MEASURED_AUTHORIZATION_REFUSALS) {
            expect(ruleIds).toContain(measured.rule);
        }
    });
});

/** The bodies measured with production credentials on 2026-12-13 and 2026-12-14 (HOS-3021). */
const USER_BAD_REQUEST_BODY = { message: 'User bad request', status: 400 };
const SITE_MISMATCH_BODY = {
    message: 'Payer is associated with a different site',
    code: 'guest_site_mismatch',
    status: 400
};

describe('TEST:3021:1 the production refusals (RP22, RP23)', () => {
    it('reads `User bad request` as PAYER_EMAIL_NOT_ACCEPTED with production credentials', async () => {
        // Act
        const error = await refusalOf(400, JSON.stringify(USER_BAD_REQUEST_BODY), 'production');

        // Assert
        expect(error.code).toBe('REJECTED');
        expect(error.authorizationRefusal).toBe('PAYER_EMAIL_NOT_ACCEPTED');
    });

    it('reads `User bad request` as only NOT_CREATED with test credentials', async () => {
        // Act
        const error = await refusalOf(400, JSON.stringify(USER_BAD_REQUEST_BODY), 'sandbox');

        // Assert
        expect(error.authorizationRefusal).toBe('NOT_CREATED');
    });

    it('reads guest_site_mismatch as PAYER_SITE_MISMATCH with production credentials', async () => {
        // Act
        const error = await refusalOf(400, JSON.stringify(SITE_MISMATCH_BODY), 'production');

        // Assert
        expect(error.code).toBe('REJECTED');
        expect(error.authorizationRefusal).toBe('PAYER_SITE_MISMATCH');
    });

    it('reads guest_site_mismatch as only NOT_CREATED with test credentials', async () => {
        // Act
        const error = await refusalOf(400, JSON.stringify(SITE_MISMATCH_BODY), 'sandbox');

        // Assert
        expect(error.authorizationRefusal).toBe('NOT_CREATED');
    });

    it('does not classify either message on another status', async () => {
        // Act
        const userBad = await refusalOf(409, JSON.stringify(USER_BAD_REQUEST_BODY), 'production');
        const site = await refusalOf(409, JSON.stringify(SITE_MISMATCH_BODY), 'production');

        // Assert
        expect(userBad.authorizationRefusal).toBeUndefined();
        expect(site.authorizationRefusal).toBeUndefined();
    });

    it('keeps the RP21 meaning under both credential modes', () => {
        // Act
        const sandbox = classifyMercadoPagoAuthorizationRefusal({
            status: 400,
            body: MEASURED_BODY,
            credentialMode: 'sandbox'
        });
        const production = classifyMercadoPagoAuthorizationRefusal({
            status: 400,
            body: MEASURED_BODY,
            credentialMode: 'production'
        });

        // Assert
        expect(sandbox).toEqual({ refusal: 'PAYER_EMAIL_NOT_ACCEPTED' });
        expect(production).toEqual({ refusal: 'NOT_CREATED' });
    });
});

describe('TEST:3021:8 RP23 matches on its code or on its message', () => {
    it('classifies a body carrying only the code, with production credentials', () => {
        // Act
        const result = classifyMercadoPagoAuthorizationRefusal({
            status: 400,
            body: { code: 'guest_site_mismatch', status: 400 },
            credentialMode: 'production'
        });

        // Assert
        expect(result).toEqual({ refusal: 'PAYER_SITE_MISMATCH' });
    });

    it('does not match the code on another status or another code', () => {
        for (const [status, code] of [
            [409, 'guest_site_mismatch'],
            [400, 'other_code']
        ] as const) {
            expect(
                classifyMercadoPagoAuthorizationRefusal({
                    status,
                    body: { code },
                    credentialMode: 'production'
                })
            ).toEqual({ refusal: undefined });
        }
    });
});
