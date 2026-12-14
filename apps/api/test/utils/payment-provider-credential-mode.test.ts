/**
 * HOS-2728: the composition root tells the adapter which credentials it runs with, so the
 * measured RP21 refusal means "payer email not accepted" only with test credentials. With
 * production credentials (`HOSPEDA_MERCADO_PAGO_SANDBOX=false`) it only says nothing was created.
 */
import { createAdjustableClock } from '@repo/test-clock';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { env } = vi.hoisted(() => ({
    env: {
        NODE_ENV: 'test' as const,
        HOSPEDA_MERCADO_PAGO_API_BASE_URL: 'https://api.mercadopago.test',
        HOSPEDA_MERCADO_PAGO_ACCESS_TOKEN: 'test-token',
        HOSPEDA_MERCADO_PAGO_TIMEOUT: 200,
        HOSPEDA_MERCADO_PAGO_SANDBOX: true
    }
}));
vi.mock('../../src/utils/env', () => ({ env }));
vi.mock('../../src/utils/mp-traffic-governor', () => ({
    getMercadoPagoTrafficGovernor: () => undefined
}));

import { defaultPaymentProvider } from '../../src/utils/payment-provider';

const clock = createAdjustableClock({ start: new Date('2026-12-06T12:00:00.000Z') });

const RP21_BODY = {
    message: 'Both payer and collector must be real or test users',
    status: 400
};

async function refusalWith(
    sandbox: boolean,
    body: Readonly<Record<string, unknown>> = RP21_BODY
): Promise<unknown> {
    env.HOSPEDA_MERCADO_PAGO_SANDBOX = sandbox;
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify(body), { status: 400 }))
    );
    const provider = defaultPaymentProvider({ clock });
    const error = await provider
        .authorize({
            reference: '976f2c54-0000-4000-8000-000000000001',
            amount: { amountMinor: 1_800_000, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'Plan',
            returnUrl: 'https://example.test/back',
            payerEmail: 'payer@example.test'
        })
        .catch((caught: unknown) => caught);
    return (error as { authorizationRefusal?: unknown }).authorizationRefusal;
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('TEST:2728:12 the default provider passes its credential mode to the adapter', () => {
    it('reads RP21 as the payer email with sandbox credentials', async () => {
        expect(await refusalWith(true)).toBe('PAYER_EMAIL_NOT_ACCEPTED');
    });

    it('reads RP21 only as NOT_CREATED with production credentials', async () => {
        expect(await refusalWith(false)).toBe('NOT_CREATED');
    });

    it('HOS-3021: reads `User bad request` as the payer email with production credentials only', async () => {
        const body = { message: 'User bad request', status: 400 };
        expect(await refusalWith(false, body)).toBe('PAYER_EMAIL_NOT_ACCEPTED');
        expect(await refusalWith(true, body)).toBe('NOT_CREATED');
    });

    it('HOS-3021: reads guest_site_mismatch as the payer site with production credentials only', async () => {
        const body = {
            message: 'Payer is associated with a different site',
            code: 'guest_site_mismatch',
            status: 400
        };
        expect(await refusalWith(false, body)).toBe('PAYER_SITE_MISMATCH');
        expect(await refusalWith(true, body)).toBe('NOT_CREATED');
    });
});
