/**
 * TEST:HOS2748:1 (fake server) — with lie M15 on by default, the fake server serves the first
 * charge of an authorization the way Mercado Pago does since 2026-12-01 (no link in the payment),
 * and the adapter still links it through our reference and the authorization's charge records.
 */
import { createAdjustableClock } from '@repo/test-clock';
import { afterEach, describe, expect, it } from 'vitest';
import { MercadoPagoPaymentProvider } from '../src/adapters/mercadopago/mercadopago-payment-provider';
import { FakePaymentProvider } from '../src/fake/fake-payment-provider';
import { startFakeProviderServer } from '../src/fake-server/fake-provider-server';

const SUBSCRIPTION = 'sub-hos-2748';
const FAKE_TOKEN = 'fake-server-token';
const AUTHORIZATION = {
    amount: { amountMinor: 1_500_000, currency: 'ARS' },
    cadence: { everyMonths: 1 },
    reference: SUBSCRIPTION,
    reason: 'Turista VIP',
    returnUrl: 'https://example.test/return'
} as const;
const clock = createAdjustableClock({ start: new Date('2026-12-01T18:39:00.000Z') });
let server: Awaited<ReturnType<typeof startFakeProviderServer>> | undefined;
afterEach(async () => {
    if (server) await server.close();
    server = undefined;
});

async function setup(args: { readonly withLookup: boolean }) {
    const fake = new FakePaymentProvider({
        clock,
        honestAbout: [{ lie: 'M8', why: 'the first charge lands at once' }]
    });
    server = await startFakeProviderServer({ provider: fake, clock });
    const { authorizationId } = await fake.authorize(AUTHORIZATION);
    await fake.approve({ authorizationId });
    const adapter = new MercadoPagoPaymentProvider({
        clock,
        baseUrl: server.url,
        accessToken: FAKE_TOKEN,
        ...(args.withLookup
            ? {
                  authorizationForReference: async ({ reference }: { reference: string }) =>
                      reference === SUBSCRIPTION ? authorizationId : null
              }
            : {})
    });
    const raw = async (path: string) => {
        const response = await fetch(`${server?.url}${path}`, {
            headers: { Authorization: ['Bearer', FAKE_TOKEN].join(' ') }
        });
        return (await response.json()) as Record<string, unknown>;
    };
    return { fake, adapter, authorizationId, raw };
}

describe('TEST:HOS2748:1 the fake server reproduces a first charge without link (M15)', () => {
    it('serves the first charge with no metadata link and no point of interaction, and a renewal with it', async () => {
        // Arrange
        const { fake, authorizationId, raw } = await setup({ withLookup: false });

        // Act
        const first = await fake.charge({
            authorizationId,
            amount: AUTHORIZATION.amount,
            reference: SUBSCRIPTION
        });
        clock.advance({ ms: 60_000 });
        const renewal = await fake.charge({
            authorizationId,
            amount: AUTHORIZATION.amount,
            reference: SUBSCRIPTION
        });
        const firstBody = await raw(`/v1/payments/${first.chargeId}`);
        const renewalBody = await raw(`/v1/payments/${renewal.chargeId}`);

        // Assert
        expect(firstBody.metadata).toEqual({});
        expect(firstBody).not.toHaveProperty('point_of_interaction');
        expect(firstBody.operation_type).toBe('regular_payment');
        expect(firstBody.external_reference).toBe(SUBSCRIPTION);
        expect(renewalBody).toHaveProperty(
            'point_of_interaction.transaction_data.subscription_id',
            authorizationId
        );
    });

    it('the adapter with our lookup links the first charge; without it, the charge reads unlinked', async () => {
        // Arrange
        const linked = await setup({ withLookup: true });
        const first = await linked.fake.charge({
            authorizationId: linked.authorizationId,
            amount: AUTHORIZATION.amount,
            reference: SUBSCRIPTION
        });
        const unlinkedAdapter = new MercadoPagoPaymentProvider({
            clock,
            baseUrl: server?.url,
            accessToken: FAKE_TOKEN
        });

        // Act
        const withLookup = (await linked.adapter.readCharge(first)).snapshot;
        const withoutLookup = (await unlinkedAdapter.readCharge(first)).snapshot;

        // Assert
        expect(withLookup.authorizationId).toBe(linked.authorizationId);
        expect(withoutLookup.authorizationId).toBeNull();
    });

    it('serves one charge record by id, and its notice decodes to the charge', async () => {
        // Arrange
        const { fake, adapter, authorizationId, raw } = await setup({ withLookup: true });
        const first = await fake.charge({
            authorizationId,
            amount: AUTHORIZATION.amount,
            reference: SUBSCRIPTION
        });
        const record = await raw(`/authorized_payments/ap-${first.chargeId}`);

        // Act
        const notice = await adapter.decodeNotice({
            headers: {},
            body: JSON.stringify({
                type: 'subscription_authorized_payment',
                data: { id: record.id }
            })
        });

        // Assert
        expect(record).toMatchObject({
            preapproval_id: authorizationId,
            payment: { id: first.chargeId }
        });
        expect(notice).toEqual({
            resourceKind: 'charge',
            resourceId: first.chargeId,
            version: '0'
        });
    });
});
