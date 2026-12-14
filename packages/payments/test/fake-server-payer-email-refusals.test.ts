/**
 * HOS-3021: the fake HTTP server reproduces RP22 (an email with `+`) and RP23 (an email of
 * another country) as the provider answered them in production, so the real adapter classifies
 * them with production credentials.
 */
import { createAdjustableClock } from '@repo/test-clock';
import { afterEach, describe, expect, it } from 'vitest';
import { MercadoPagoPaymentProvider } from '../src/adapters/mercadopago/mercadopago-payment-provider';
import { FakePaymentProvider } from '../src/fake/fake-payment-provider';
import { payerEmailRefusal } from '../src/fake/fake-rules';
import { type FakeProviderServer, startFakeProviderServer } from '../src/fake-server';
import type { PaymentProviderError } from '../src/provider/errors';

let server: FakeProviderServer | undefined;
afterEach(async () => {
    await server?.close();
    server = undefined;
});

async function authorizeAs(args: {
    readonly payerEmail: string;
    readonly credentialMode: 'sandbox' | 'production';
}) {
    const clock = createAdjustableClock({ start: new Date('2026-12-14T03:00:00.000Z') });
    server = await startFakeProviderServer({
        provider: new FakePaymentProvider({ clock }),
        clock
    });
    const adapter = new MercadoPagoPaymentProvider({
        clock,
        baseUrl: server.url,
        accessToken: 'test-token',
        credentialMode: args.credentialMode
    });
    return adapter
        .authorize({
            reference: '976f2c54-0000-4000-8000-000000000003',
            amount: { amountMinor: 1800000, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            reason: 'Plan',
            returnUrl: 'https://example.test/back',
            payerEmail: args.payerEmail
        })
        .then(
            (created) => ({ created, error: undefined }),
            (error: unknown) => ({ created: undefined, error: error as PaymentProviderError })
        );
}

describe('TEST:3021:2 the fake tells RP22 and RP23 over HTTP', () => {
    it('refuses an email with `+` as `User bad request`, classified under production credentials', async () => {
        // Act
        const { error } = await authorizeAs({
            payerEmail: 'someone+probe@gmail.com',
            credentialMode: 'production'
        });

        // Assert
        expect(error?.code).toBe('REJECTED');
        expect(error?.authorizationRefusal).toBe('PAYER_EMAIL_NOT_ACCEPTED');
        expect(error?.cause).toMatchObject({ status: 400, body: { message: 'User bad request' } });
    });

    it('refuses an email of another country as guest_site_mismatch, classified under production credentials', async () => {
        // Act
        const { error } = await authorizeAs({
            payerEmail: 'probe@foreign-site.invalid',
            credentialMode: 'production'
        });

        // Assert
        expect(error?.authorizationRefusal).toBe('PAYER_SITE_MISMATCH');
        expect(error?.cause).toMatchObject({
            status: 400,
            body: { code: 'guest_site_mismatch' }
        });
    });

    it('accepts an invented email without `+`', async () => {
        // Act
        const { created, error } = await authorizeAs({
            payerEmail: 'probe@noexiste-hospeda-probe.com.ar',
            credentialMode: 'production'
        });

        // Assert
        expect(error).toBeUndefined();
        expect(created?.authorizationId).toBeTruthy();
    });

    it('answers nothing for a missing or blank email', () => {
        expect(payerEmailRefusal({ payerEmail: undefined })).toBeNull();
        expect(payerEmailRefusal({ payerEmail: '  ' })).toBeNull();
    });
});
