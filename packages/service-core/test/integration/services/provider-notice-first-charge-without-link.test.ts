/**
 * HOS-2748 (TEST:HOS2748:1, service side): since 2026-12-01 Mercado Pago sends a subscription's
 * FIRST charge with no link to its preapproval (lie M15). Through the real adapter, the fake
 * Mercado Pago server and the real database, the charge must still be recorded exactly as when the
 * payment named its preapproval, whichever of its two notices (`payment`,
 * `subscription_authorized_payment`) arrives first, and however many times.
 */
import { billingDeadlineVersions, eq, payments, subscriptions, users } from '@repo/db';
import { type AuthorizationForReference, MercadoPagoPaymentProvider } from '@repo/payments';
import { encodeFakeNotice, FakePaymentProvider } from '@repo/payments/fake';
import { startFakeProviderServer } from '@repo/payments/fake-server';
import type { BillingDeadlineValues } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { receiveProviderDelivery } from '../../../src/services/billing/notice/receive-provider-delivery.service.js';
import { createAuthorizationForReference } from '../../../src/services/billing/payment/authorization-for-reference.js';
import type { BeforeCancelNotice } from '../../../src/services/billing/subscription/start-subscription.service.js';
import { startSubscription } from '../../../src/services/billing/subscription/start-subscription.service.js';
import { closeServiceTestPool, getServiceTestDb, getServiceTestPool } from './helpers.js';
import { nextPlanVersionRank } from './support/plan-version-rank.js';
import { noTouristVip } from './support/tourist-vip.js';

afterAll(closeServiceTestPool);
const base = new Date('2026-12-01T18:39:00.000Z');
let millis = 0;
const clock = {
    now: () => new Date(base.getTime() + millis),
    advance: ({ ms }: { readonly ms: number }) => {
        millis += ms;
    },
    set: ({ at }: { readonly at: Date }) => {
        millis = at.getTime() - base.getTime();
    }
};
const beforeCancelNotice: BeforeCancelNotice = { beforeCancel: async () => 'SENT' };
const FAKE_TOKEN = 'fake-server-token';
const WEBHOOKS_URL = 'https://api.example.test/api/v1/webhooks/mercadopago?source_news=webhooks';
const planPolicy = async () => ({
    graceDays: 10,
    allowsPause: false,
    current: true,
    sellable: true
});
const values = {
    '10': { cardHours: 72, manualDays: 7 },
    '11': { noticeDays: 60, contactDays: [30, 7] },
    '12': { noticeDays: 60, contactDays: [30, 7] },
    '13': { daysBefore: [5, 1] },
    '14': { daysBefore: 7 },
    '15': { hoursRemaining: 24 },
    '16': { days: 7 },
    '17': { days: 7 },
    '18': { days: 180 },
    '19': { minutes: 60 }
} satisfies BillingDeadlineValues;

const servers: { close(): Promise<void> }[] = [];
afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.close()));
});

/** A pending subscription authorized on the fake, served over HTTP and read by the real adapter. */
async function setup(args: {
    readonly linkInPayment: boolean;
    readonly lookup: AuthorizationForReference | undefined;
}) {
    await getServiceTestDb()
        .insert(billingDeadlineVersions)
        .values({ version: 1, values })
        .onConflictDoNothing();
    const [user] = await getServiceTestDb()
        .insert(users)
        .values({
            email: `hos-2748-${crypto.randomUUID()}@example.test`,
            displayName: 'HOS-2748',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning();
    if (!user) throw new Error('missing user');
    const planId = (
        await getServiceTestPool().query<{ id: string }>(
            'INSERT INTO plan (vertical, slug, name) VALUES ($1, $2, $3) RETURNING id',
            ['tourist', `hos-2748-${crypto.randomUUID()}`, 'Turista VIP']
        )
    ).rows[0]?.id;
    if (!planId) throw new Error('missing plan');
    const versionId = (
        await getServiceTestPool().query<{ id: string }>(
            "INSERT INTO plan_version (plan_id, vertical, rank, sellable, current, trial_days, allows_pause, inherits_tourist_vip) VALUES ($1, 'tourist', $2, true, true, 0, false, false) RETURNING id",
            [planId, nextPlanVersionRank()]
        )
    ).rows[0]?.id;
    if (!versionId) throw new Error('missing version');
    const optionId = (
        await getServiceTestPool().query<{ id: string }>(
            "INSERT INTO billing_option (plan_version_id, cycle, amount, currency) VALUES ($1, 'monthly', 1500000, 'ARS') RETURNING id",
            [versionId]
        )
    ).rows[0]?.id;
    if (!optionId) throw new Error('missing option');
    const fake = args.linkInPayment
        ? new FakePaymentProvider({
              clock,
              idNamespace: crypto.randomUUID(),
              honestAbout: [
                  { lie: 'M1', why: 'fixture signup must succeed' },
                  { lie: 'M8', why: 'the first charge lands at once' },
                  {
                      lie: 'M15',
                      why: 'the control: the shape before 2026-12-01, link in the payment'
                  }
              ]
          })
        : new FakePaymentProvider({
              clock,
              idNamespace: crypto.randomUUID(),
              honestAbout: [
                  { lie: 'M1', why: 'fixture signup must succeed' },
                  { lie: 'M8', why: 'the first charge lands at once' }
              ]
          });
    const server = await startFakeProviderServer({ provider: fake, clock });
    servers.push(server);
    const adapter = new MercadoPagoPaymentProvider({
        clock,
        baseUrl: server.url,
        accessToken: FAKE_TOKEN,
        ...(args.lookup ? { authorizationForReference: args.lookup } : {})
    });
    const started = await startSubscription(
        { userId: user.id, billingOptionId: optionId, returnUrl: 'https://example.test' },
        {
            provider: fake,
            clock,
            beforeCancelNotice,
            touristVipInheritance: noTouristVip,
            planPolicy
        }
    );
    await fake.approve({ authorizationId: started.authorizationId });
    return { fake, adapter, started };
}

function deliver(adapter: MercadoPagoPaymentProvider, body: string) {
    millis += 250;
    return receiveProviderDelivery(
        { url: `${WEBHOOKS_URL}&t=${crypto.randomUUID()}`, delivery: { headers: {}, body } },
        {
            provider: adapter,
            clock,
            beforeCancelNotice,
            planPolicy,
            touristVipInheritance: noTouristVip
        }
    );
}

const paymentNotice = (chargeId: string) =>
    JSON.stringify({ type: 'payment', data: { id: chargeId } });
const recordNotice = (chargeId: string) =>
    JSON.stringify({ type: 'subscription_authorized_payment', data: { id: `ap-${chargeId}` } });
const authorizationNotice = (authorizationId: string) =>
    encodeFakeNotice({
        notice: { resourceKind: 'authorization', resourceId: authorizationId, version: '7' },
        format: 'json'
    }).body;

async function paymentRowsOf(subscriptionId: string) {
    return await getServiceTestDb()
        .select({ status: payments.status, providerFactId: payments.providerFactId })
        .from(payments)
        .where(eq(payments.subscriptionId, subscriptionId));
}

async function statusOf(subscriptionId: string) {
    const [row] = await getServiceTestDb()
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.id, subscriptionId));
    return row?.status;
}

const ourLookup = () => createAuthorizationForReference({ provider: 'MERCADO_PAGO' });

describe('TEST:HOS2748:1 a first charge without link is recorded like one with it', () => {
    it('regression: without our lookup, the charge with no link is lost as UNKNOWN_RESOURCE (the bug)', async () => {
        // Arrange
        const { fake, adapter, started } = await setup({ linkInPayment: false, lookup: undefined });
        await deliver(adapter, authorizationNotice(started.authorizationId));
        const { chargeId } = await fake.charge({
            authorizationId: started.authorizationId,
            amount: { amountMinor: 1_500_000, currency: 'ARS' },
            reference: started.subscriptionId
        });

        // Act
        const result = await deliver(adapter, paymentNotice(chargeId));

        // Assert
        expect(result.outcome).toBe('UNKNOWN_RESOURCE');
        expect(await paymentRowsOf(started.subscriptionId)).toEqual([]);
    });

    it.each([
        ['payment notice first', ['payment', 'record', 'payment', 'record'] as const],
        ['record notice first', ['record', 'payment', 'record', 'payment'] as const]
    ])('approved, %s: exactly one credited payment row, as with the link in the payment', async (_label, order) => {
        const results: Record<string, unknown> = {};
        for (const linkInPayment of [true, false]) {
            // Arrange
            const { fake, adapter, started } = await setup({ linkInPayment, lookup: ourLookup() });
            await deliver(adapter, authorizationNotice(started.authorizationId));
            const { chargeId } = await fake.charge({
                authorizationId: started.authorizationId,
                amount: { amountMinor: 1_500_000, currency: 'ARS' },
                reference: started.subscriptionId
            });

            // Act
            const outcomes = [];
            for (const kind of order)
                outcomes.push(
                    (
                        await deliver(
                            adapter,
                            kind === 'payment' ? paymentNotice(chargeId) : recordNotice(chargeId)
                        )
                    ).outcome
                );

            // Assert
            const rows = await paymentRowsOf(started.subscriptionId);
            expect(rows).toEqual([{ status: 'SUCCEEDED', providerFactId: chargeId }]);
            expect(outcomes[0]).toBe('PAYMENT_CREDITED');
            expect(outcomes.slice(1)).toEqual([
                'PAYMENT_ALREADY_CREDITED',
                'PAYMENT_ALREADY_CREDITED',
                'PAYMENT_ALREADY_CREDITED'
            ]);
            results[String(linkInPayment)] = {
                outcomes,
                status: await statusOf(started.subscriptionId),
                rows: rows.map((row) => row.status)
            };
        }
        expect(results.false).toEqual(results.true);
    });

    it('rejected first charge without link: the decline path runs exactly as with the link', async () => {
        const results: Record<string, unknown> = {};
        for (const linkInPayment of [true, false]) {
            // Arrange
            const { fake, adapter, started } = await setup({ linkInPayment, lookup: ourLookup() });
            const { chargeId } = await fake.declineCharge({
                authorizationId: started.authorizationId,
                declineReason: 'cc_rejected_high_risk'
            });
            // HOS-1731: a pending signup is declined once its authorization reads cancelled.
            await fake.cancel({ authorizationId: started.authorizationId });

            // Act
            const first = await deliver(adapter, paymentNotice(chargeId));
            const again = await deliver(adapter, recordNotice(chargeId));

            // Assert
            const rows = await paymentRowsOf(started.subscriptionId);
            expect(first.outcome).toBe('S16');
            expect(rows).toHaveLength(1);
            expect(rows[0]?.providerFactId).toBe(chargeId);
            results[String(linkInPayment)] = {
                first: first.outcome,
                again: again.outcome,
                status: await statusOf(started.subscriptionId),
                rows: rows.map((row) => row.status)
            };
        }
        expect(results.false).toEqual(results.true);
        expect(results.false).toMatchObject({ status: 'CHARGE_DECLINED', rows: ['FAILED'] });
    });
});
