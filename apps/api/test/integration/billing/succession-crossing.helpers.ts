/**
 * The suites that change a plan through a new checkout (HOS-55): production wiring but the
 * provider, a fake behind the HTTP adapter.
 */
import { randomUUID } from 'node:crypto';
import { eq, getDb, providerLinks, subscriptions } from '@repo/db';
import { MercadoPagoPaymentProvider } from '@repo/payments';
import { FAKE_NOTICE_DELAY_MS, FakePaymentProvider } from '@repo/payments/fake';
import { type FakeProviderServer, startFakeProviderServer } from '@repo/payments/fake-server';
import { LimitKeyEnum, PermissionEnum } from '@repo/schemas';
import { activateSubscription, startSubscription } from '@repo/service-core';
import { createAdjustableClock } from '@repo/test-clock';
import { afterAll, afterEach, beforeAll, beforeEach, expect } from 'vitest';
import { initApp } from '../../../src/app';
import { subscriptionWindowExpiryJob } from '../../../src/cron/jobs/subscription-window-expiry.job';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import {
    drainListingCoverageRecalculations,
    subscribeListingCoverageRecalculation
} from '../../../src/utils/listing-publication/coverage-listener';
import { apiLogger } from '../../../src/utils/logger';
import { injectPaymentProvider } from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders } from '../billing-subscription/revocation-route-fixtures';
import {
    createOwner,
    ensureAccommodationCatalog
} from '../listing-publication/publication-routes.helpers';
import { type Limits, listingsOf, seedPlan, unitsOf } from './unit-downgrade.helpers';

const START = new Date('2026-10-10T12:00:00.000Z');
const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
const LISTINGS = LimitKeyEnum.MAX_ACCOMMODATIONS;
const COMPLEX = LimitKeyEnum.MAX_COMPLEX_UNITS;
const webhookSecret = randomUUID();

export const clock = createAdjustableClock({ start: START });
export const fake = new FakePaymentProvider({
    idNamespace: randomUUID(),
    clock,
    honestAbout: [{ lie: 'M1', why: 'fixture signup' }]
});
let app: ReturnType<typeof initApp>;
let server: FakeProviderServer;
let provider: MercadoPagoPaymentProvider;
let stopListening: (() => void) | undefined;

/** The instant an hour later. */
export const advance = () => {
    clock.advance({ ms: HOUR });
    return clock.now();
};

/** Registers the setup of a suite. `beforeEachCase` resets what the suite itself holds. */
export function setUpCrossings(beforeEachCase: () => void): void {
    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        process.env.HOSPEDA_MERCADO_PAGO_WEBHOOK_SECRET = webhookSecret;
        await testDb.setup();
        validateApiEnv();
        server = await startFakeProviderServer({ provider: fake, clock });
        provider = new MercadoPagoPaymentProvider({
            clock,
            baseUrl: server.url,
            accessToken: randomUUID()
        });
        injectClock({ clock });
        injectPaymentProvider({ provider });
        app = initApp({ clock, paymentProvider: provider });
    });
    beforeEach(async () => {
        beforeEachCase();
        await testDb.clean();
        await ensureAccommodationCatalog();
        stopListening = subscribeListingCoverageRecalculation();
    });
    afterEach(async () => {
        await drainListingCoverageRecalculations();
        stopListening?.();
        await testDb.clean();
    });
    afterAll(async () => {
        await server.close();
        await testDb.teardown();
    });
}

/**
 * An owner on a monthly plan with room for everything, and the lower annual one it asks for. With
 * `lateral`, the plan held is a common one and the lower one, for complexes, is monthly too.
 */
export async function ownerWithCrossing(target: Limits, { lateral = false } = {}) {
    const { id: ownerId } = await createOwner();
    const source = lateral
        ? await seedPlan({ [LISTINGS]: 20 }, { family: 'SINGLE' })
        : await seedPlan({ [LISTINGS]: 20, [COMPLEX]: 20 });
    const lower = await seedPlan(target, { cycle: lateral ? 'monthly' : 'annual', sellable: true });
    const ports = {
        provider,
        clock,
        planPolicy: async () => ({
            graceDays: 10,
            allowsPause: false,
            current: true,
            sellable: true
        }),
        beforeCancelNotice: { beforeCancel: async () => 'SENT' as const },
        touristVipInheritance: { inherits: async () => false }
    };
    const started = await startSubscription(
        {
            userId: ownerId,
            billingOptionId: source.billingOptionId,
            returnUrl: 'https://example.test/return',
            payerEmail: 'payer@example.test'
        },
        ports
    );
    await fake.approve({ authorizationId: started.authorizationId });
    expect(await activateSubscription(started.subscriptionId, ports)).toMatchObject({
        activated: true
    });
    await getDb()
        .update(subscriptions)
        .set({ nextChargeAt: new Date(clock.now().getTime() + 30 * DAY) })
        .where(eq(subscriptions.id, started.subscriptionId));

    const headers = actorHeaders({
        id: ownerId,
        role: 'USER',
        permissions: [PermissionEnum.BILLING_VIEW_OWN]
    });
    const post = (keepSelection?: Record<string, readonly string[]>) =>
        app.request(
            `/api/v1/protected/billing-subscription/${started.subscriptionId}/plan-change`,
            {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    billingOptionId: lower.billingOptionId,
                    payerEmail: 'payer@example.test',
                    ...(keepSelection ? { keepSelection } : {})
                })
            }
        );
    /** Asks for the change, and gives the successor that waits for its checkout. */
    const ask = async (keepSelection?: Record<string, readonly string[]>) => {
        const response = await post(keepSelection);
        const text = await response.text();
        expect(response.status, text).toBe(200);
        const { data } = JSON.parse(text);
        expect(data.outcome).toBe('SUCCESSION');
        const [link] = await getDb()
            .select({ authorizationId: providerLinks.providerId })
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, data.subscriptionId));
        return {
            subscriptionId: data.subscriptionId as string,
            authorizationId: link?.authorizationId ?? '',
            text
        };
    };
    return { ownerId, headers, predecessorId: started.subscriptionId, post, ask };
}

/** Authorizes the checkout and delivers its notice. `deliver` repeats the same notice. */
export async function authorize(authorizationId: string) {
    server.mercadoPagoDeliveries({ webhookSecret });
    await fake.approve({ authorizationId });
    clock.advance({ ms: FAKE_NOTICE_DELAY_MS });
    const delivery = server
        .mercadoPagoDeliveries({ webhookSecret })
        .deliveries.find(
            ({ query }) => new URLSearchParams(query).get('data.id') === authorizationId
        );
    if (!delivery) throw new Error('Missing authorization delivery');
    const deliver = async () => {
        const response = await app.request(`/api/v1/webhooks/mercadopago?${delivery.query}`, {
            method: 'POST',
            headers: { ...delivery.headers, 'user-agent': 'vitest' },
            body: delivery.body
        });
        expect(response.status).toBe(200);
        await drainListingCoverageRecalculations();
    };
    await deliver();
    return { deliver };
}

/** The cron that closes the authorization windows, or activates what it finds authorized. */
export async function runWindowCron() {
    const result = await subscriptionWindowExpiryJob.handler({
        logger: apiLogger,
        startedAt: new Date(),
        dryRun: false
    } as never);
    expect(result).toMatchObject({ success: true, errors: 0 });
    await drainListingCoverageRecalculations();
}

export async function statusOf(subscriptionId: string) {
    const [row] = await getDb()
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.id, subscriptionId));
    return row?.status;
}

/** Everything a plan change could move. */
export const contentOf = async (ownerId: string) => ({
    units: await unitsOf(ownerId),
    listings: await listingsOf(ownerId)
});

/** How many requests reached the provider so far. */
export const providerRequests = (): number => server.requests().length;

/** The app of the suite, once it is set up. */
export const request: ReturnType<typeof initApp>['request'] = (...input) => app.request(...input);
