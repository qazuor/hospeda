import type { Clock } from '@repo/billing-verticals-contract';
import { MercadoPagoPaymentProvider, type PaymentProvider } from '@repo/payments';
import {
    CHARGE_SNAPSHOT_PROVIDER,
    createAuthorizationForReference,
    createChargeSnapshotRecordingProvider,
    createDbChargeSnapshotRecorder
} from '@repo/service-core';
import { env } from './env';
import { apiLogger } from './logger';
import { getMercadoPagoTrafficGovernor } from './mp-traffic-governor';

let injectedProvider: PaymentProvider | undefined;

/** Composition root injection; tests can supply the fake without importing it in production. */
export function injectPaymentProvider(input: { readonly provider: PaymentProvider }): void {
    injectedProvider = createChargeSnapshotRecordingProvider({
        provider: input.provider,
        recorder: createDbChargeSnapshotRecorder({ provider: CHARGE_SNAPSHOT_PROVIDER })
    });
}

export function defaultPaymentProvider(input: { readonly clock: Clock }): PaymentProvider {
    const governor = getMercadoPagoTrafficGovernor();
    return new MercadoPagoPaymentProvider({
        clock: input.clock,
        baseUrl: env.HOSPEDA_MERCADO_PAGO_API_BASE_URL,
        accessToken: env.HOSPEDA_MERCADO_PAGO_ACCESS_TOKEN,
        timeoutMs: env.HOSPEDA_MERCADO_PAGO_TIMEOUT,
        // HOS-2179 (owner): a plain-http return URL on localhost is for local development
        // only. The env schema defaults an unset NODE_ENV to `development`, so this check
        // alone does not keep production on https: the API image does, by pinning
        // `ENV NODE_ENV=production` in its runner stage (apps/api/Dockerfile).
        allowLocalHttpReturnUrl: env.NODE_ENV === 'development' || env.NODE_ENV === 'test',
        // HOS-2748: a first charge no longer names its authorization; the adapter links it
        // through our subscription id (its reference) and confirms it with the charge records.
        authorizationForReference: createAuthorizationForReference({
            provider: CHARGE_SNAPSHOT_PROVIDER
        }),
        // HOS-2748: e.g. a charge linked only by our reference that its authorization never
        // listed past the deferral window. The context carries ids only, never personal data.
        warn: ({ message, context }) => apiLogger.warn({ message, ...context }),
        // HOS-2728: a refusal measured only with test credentials (RP21) keeps its meaning
        // (the payer email) only in sandbox; with production credentials it says nothing more.
        credentialMode: env.HOSPEDA_MERCADO_PAGO_SANDBOX ? 'sandbox' : 'production',
        ...(governor ? { governor } : {})
    });
}

export function getPaymentProvider(): PaymentProvider {
    if (!injectedProvider) throw new Error('Payment provider has not been injected');
    return injectedProvider;
}
