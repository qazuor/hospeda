/**
 * HOS-3361 (AC-5.10, lie M15): the first charge of an agreement checkout the creations sweep
 * re-created names no preapproval. Through the real adapter, the fake Mercado Pago server and
 * the real database it is still tied to the payer by `external_reference`, and credited once.
 * While the charge record is not readable yet, the notice is deferred and nothing is written.
 */
import {
    agreements,
    agreementVersions,
    billingDeadlineVersions,
    eq,
    idempotencyKeys,
    inArray,
    payments,
    providerLinks,
    subscriptions
} from '@repo/db';
import { MercadoPagoPaymentProvider } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import { startFakeProviderServer } from '@repo/payments/fake-server';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAdjustableClock } from '../../../../test-clock/src/adjustable-clock.js';
import { receiveProviderDelivery } from '../../../src/services/billing/notice/receive-provider-delivery.service.js';
import { createAuthorizationForReference } from '../../../src/services/billing/payment/authorization-for-reference.js';
import { runCreationsSweep } from '../../../src/services/billing/reconciliation/creations/creations-sweep.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    reconciliationDeadlineValues,
    resetSeededReconciliationInventory,
    trackPendingCreation,
    withSeededPendingCreations
} from './reconciliation-sweep-fixtures.js';
import { noTouristVip } from './support/tourist-vip.js';

const NOW = new Date('2026-12-26T13:00:00.000Z');
const AMOUNT = { amountMinor: 7777, currency: 'ARS' } as const;
const WEBHOOKS_URL = 'https://api.example.test/api/v1/webhooks/mercadopago?source_news=webhooks';

let server: Awaited<ReturnType<typeof startFakeProviderServer>> | undefined;
beforeEach(resetSeededReconciliationInventory);
afterEach(async () => {
    await server?.close();
    server = undefined;
});
afterAll(closeServiceTestPool);

/**
 * A payer whose checkout the sweep re-created and the customer approved, with M15 on. The
 * activation funnel is another issue's work, so the rows are moved to `ACTIVE` directly.
 */
async function setup() {
    const time = createAdjustableClock({ start: NOW });
    const db = getServiceTestDb();
    await db
        .insert(billingDeadlineVersions)
        .values({ version: 1, values: reconciliationDeadlineValues })
        .onConflictDoNothing();
    const agreement = await db.transaction((tx) =>
        seedAgreement({ tx, state: 'PENDING', amountMinor: AMOUNT.amountMinor })
    );
    await db.insert(idempotencyKeys).values({
        key: crypto.randomUUID(),
        operation: 'PREAPPROVAL_CREATE',
        subjectId: agreement.payerId,
        createdAt: new Date(NOW.getTime() - 3_600_000)
    });
    trackPendingCreation(agreement.payerId);
    const fake = new FakePaymentProvider({
        clock: time,
        idNamespace: crypto.randomUUID(),
        honestAbout: [{ lie: 'M8', why: 'the first charge lands at once' }]
    });
    const summary = await withSeededPendingCreations(() =>
        runCreationsSweep(
            {},
            { provider: fake, clock: time, returnUrl: 'https://example.test', random: () => 0 }
        )
    );
    expect(summary.recreated).toBe(1);
    const [link] = await db
        .select()
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, agreement.payerId));
    const authorizationId = link?.providerId ?? '';
    const { snapshot: recovered } = await fake.readAuthorization({ authorizationId });
    expect(recovered.reference).toBe(agreement.payerId);
    await fake.approve({ authorizationId });
    await db
        .update(subscriptions)
        .set({ status: 'ACTIVE' })
        .where(inArray(subscriptions.id, [agreement.payerId, ...agreement.childIds]));
    await db
        .update(agreementVersions)
        .set({ status: 'ACTIVE', activatedAt: NOW })
        .where(eq(agreementVersions.id, agreement.versionId));
    await db
        .update(agreements)
        .set({ status: 'ACTIVE' })
        .where(eq(agreements.id, agreement.agreementId));
    server = await startFakeProviderServer({ provider: fake, clock: time });
    // The provider writes the charge record after the charge: `hidden` is that gap.
    const records = { hidden: false };
    const adapter = new MercadoPagoPaymentProvider({
        clock: time,
        baseUrl: server.url,
        accessToken: 'fake-server-token',
        fetch: async (input, init) => {
            const url = input instanceof Request ? input.url : String(input);
            return records.hidden && url.includes('/authorized_payments/search')
                ? Response.json({ paging: { offset: 0, limit: 10, total: 0 }, results: [] })
                : fetch(input, init);
        },
        authorizationForReference: createAuthorizationForReference({ provider: 'MERCADO_PAGO' })
    });
    const { chargeId } = await fake.charge({
        authorizationId,
        amount: AMOUNT,
        reference: recovered.reference
    });
    const deliver = async () => {
        time.advance({ ms: 250 });
        const result = await receiveProviderDelivery(
            {
                url: `${WEBHOOKS_URL}&t=${crypto.randomUUID()}`,
                delivery: {
                    headers: {},
                    body: JSON.stringify({ type: 'payment', data: { id: chargeId } })
                }
            },
            {
                provider: adapter,
                clock: time,
                beforeCancelNotice: { beforeCancel: async () => 'SENT' },
                planPolicy: async () => ({
                    graceDays: 10,
                    allowsPause: false,
                    current: true,
                    sellable: true
                }),
                touristVipInheritance: noTouristVip
            }
        );
        return result.outcome;
    };
    const paymentRows = () =>
        db
            .select({ status: payments.status, providerFactId: payments.providerFactId })
            .from(payments)
            .where(inArray(payments.subscriptionId, [agreement.payerId, ...agreement.childIds]));
    return { ...agreement, fake, chargeId, records, deliver, paymentRows };
}

describe('first charge of a re-created agreement checkout (AC-5.10, M15 on)', () => {
    it('is tied to the payer by its reference and credited exactly once', async () => {
        const { fake, chargeId, payerId, deliver, paymentRows } = await setup();
        // The premise: the wire payload really names no preapproval.
        expect(fake.chargeLinkHiddenInPayload({ chargeId })).toBe(true);

        expect(await deliver()).toBe('PAYMENT_CREDITED');
        expect(await deliver()).toBe('PAYMENT_ALREADY_CREDITED');

        expect(await paymentRows()).toEqual([{ status: 'SUCCEEDED', providerFactId: chargeId }]);
        const [row] = await getServiceTestDb()
            .select({ subscriptionId: payments.subscriptionId })
            .from(payments)
            .where(eq(payments.providerFactId, chargeId));
        expect(row?.subscriptionId).toBe(payerId);
    });

    it('defers the notice and writes nothing while the charge record is not readable', async () => {
        const { deliver, paymentRows, chargeId, records } = await setup();
        records.hidden = true;

        expect(await deliver()).toBe('DEFERRED');
        expect(await paymentRows()).toEqual([]);

        records.hidden = false;
        expect(await deliver()).toBe('PAYMENT_CREDITED');
        expect(await paymentRows()).toEqual([{ status: 'SUCCEEDED', providerFactId: chargeId }]);
    });
});
