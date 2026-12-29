/**
 * What stays published when a downgrade also changes the billing cycle (HOS-55, U10.6b, AC-16.8).
 * That change is a succession: the owner asks through the route, authorizes another checkout, and
 * the webhook or the cron activates it. Everything is the production wiring but the provider, a fake
 * behind the HTTP adapter. When the choice is checked and which one wins on a retry is in
 * `packages/service-core/test/integration/services/succession-keep-selection.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodations,
    accommodationUnits,
    eq,
    getDb,
    inArray,
    providerLinks,
    subscriptions
} from '@repo/db';
import { MercadoPagoPaymentProvider } from '@repo/payments';
import { FAKE_NOTICE_DELAY_MS, FakePaymentProvider } from '@repo/payments/fake';
import { type FakeProviderServer, startFakeProviderServer } from '@repo/payments/fake-server';
import { LimitKeyEnum, PermissionEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { activateSubscription, type SurplusStep, startSubscription } from '@repo/service-core';
import { createAdjustableClock } from '@repo/test-clock';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { subscriptionWindowExpiryJob } from '../../../src/cron/jobs/subscription-window-expiry.job';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { getCoverageNotices } from '../../../src/utils/listing-access/coverage-notices';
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
import { commonListings } from '../listing-publication/unit-publication.helpers';
import {
    agedUnits,
    expectStable,
    inState,
    type Limits,
    listingStatus,
    listingsOf,
    seedPlan,
    sorted,
    unitsOf
} from './unit-downgrade.helpers';

/** What happens right before the real step, and how many times it ran. */
const step = vi.hoisted(() => ({
    before: undefined as (() => Promise<void>) | undefined,
    runs: 0
}));
vi.mock(
    '../../../src/utils/listing-publication/scheduled-change-surplus-step',
    async (original) => {
        const real = await original<{ createScheduledChangeSurplusStep: () => SurplusStep }>();
        return {
            createScheduledChangeSurplusStep: (): SurplusStep => ({
                reconcile: async (input) => {
                    step.runs += 1;
                    await step.before?.();
                    await real.createScheduledChangeSurplusStep().reconcile(input);
                }
            })
        };
    }
);

const START = new Date('2026-10-10T12:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const { PUBLISHED, UNPUBLISHED_BY_BILLING } = PublicationStatusEnum;
const LISTINGS = LimitKeyEnum.MAX_ACCOMMODATIONS;
const COMPLEX = LimitKeyEnum.MAX_COMPLEX_UNITS;
const webhookSecret = randomUUID();

const clock = createAdjustableClock({ start: START });
const fake = new FakePaymentProvider({
    idNamespace: randomUUID(),
    clock,
    honestAbout: [{ lie: 'M1', why: 'fixture signup' }]
});
let app: ReturnType<typeof initApp>;
let server: FakeProviderServer;
let provider: MercadoPagoPaymentProvider;
let stopListening: (() => void) | undefined;

/** The instant an hour later. */
const advance = () => {
    clock.advance({ ms: HOUR });
    return clock.now();
};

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
    step.before = undefined;
    step.runs = 0;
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

/** An owner on a monthly plan with room for everything, and the lower annual one it asks for. */
async function ownerWithCrossing(target: Limits) {
    const { id: ownerId } = await createOwner();
    const source = await seedPlan({ [LISTINGS]: 20, [COMPLEX]: 20 });
    const lower = await seedPlan(target, { cycle: 'annual', sellable: true });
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
async function authorize(authorizationId: string) {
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
async function runWindowCron() {
    const result = await subscriptionWindowExpiryJob.handler({
        logger: apiLogger,
        startedAt: new Date(),
        dryRun: false
    } as never);
    expect(result).toMatchObject({ success: true, errors: 0 });
    await drainListingCoverageRecalculations();
}

async function statusOf(subscriptionId: string) {
    const [row] = await getDb()
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.id, subscriptionId));
    return row?.status;
}

/** Everything a plan change could move. */
const contentOf = async (ownerId: string) => ({
    units: await unitsOf(ownerId),
    listings: await listingsOf(ownerId)
});

describe('a lower plan with another cycle', () => {
    it('keeps the chosen units, with the cap of the new plan alone (AC-16.8)', async () => {
        const { ownerId, predecessorId, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { listingId, published } = await agedUnits({ ownerId, published: 5 });
        const before = await contentOf(ownerId);
        const chosen = published.slice(3);
        const { subscriptionId, authorizationId } = await ask({ [COMPLEX]: chosen });
        await drainListingCoverageRecalculations();
        expect(await contentOf(ownerId)).toEqual(before);
        // The old one, of 20 units, is still alive when the step runs: it must not add its cap.
        let predecessorAtStep: string | undefined;
        step.before = async () => {
            predecessorAtStep = await statusOf(predecessorId);
        };

        await authorize(authorizationId);

        expect(step.runs).toBe(1);
        expect(predecessorAtStep).toBe('ACTIVE');
        expect(await statusOf(subscriptionId)).toBe('ACTIVE');
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(chosen));
        expect(await inState(ownerId, 'STORED')).toEqual(sorted(published.slice(0, 3)));
        expect(await listingStatus(listingId)).toBe(PUBLISHED);
        await expectStable(ownerId, advance);
    });

    it('does the same when the cron finds an authorization no notice told about', async () => {
        const { ownerId, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 5 });
        const chosen = published.slice(3);
        const { subscriptionId, authorizationId } = await ask({ [COMPLEX]: chosen });
        await fake.approve({ authorizationId });
        clock.advance({ ms: 4 * DAY });

        await runWindowCron();

        expect(await statusOf(subscriptionId)).toBe('ACTIVE');
        expect(step.runs).toBe(1);
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(chosen));
        await expectStable(ownerId, advance);
    });

    it('keeps the chosen ones when the old plan ended before the checkout was authorized', async () => {
        const { ownerId, predecessorId, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { listingId, published } = await agedUnits({ ownerId, published: 5, complete: true });
        const chosen = published.slice(3);
        const { subscriptionId, authorizationId } = await ask({ [COMPLEX]: chosen });
        // As the close of a predecessor leaves them: it is over and nothing links the two.
        await getDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.id, predecessorId));
        await getDb()
            .update(subscriptions)
            .set({ succeedsId: null })
            .where(eq(subscriptions.id, subscriptionId));
        await getCoverageNotices().emitCoverageChanged({
            userId: ownerId,
            vertical: VerticalEnum.ACCOMMODATION,
            sourceType: 'SUBSCRIPTION',
            change: 'REMOVED'
        });
        await drainListingCoverageRecalculations();
        expect(await listingStatus(listingId)).toBe(UNPUBLISHED_BY_BILLING);

        await authorize(authorizationId);

        expect(await statusOf(subscriptionId)).toBe('ACTIVE');
        expect(step.runs).toBe(1);
        expect(await listingStatus(listingId)).toBe(PUBLISHED);
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(chosen));
        await expectStable(ownerId, advance);
    });

    it('without a choice keeps the oldest', async () => {
        const { ownerId, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 5 });
        const { authorizationId } = await ask();

        await authorize(authorizationId);

        expect(step.runs).toBe(0);
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(published.slice(0, 2)));
        await expectStable(ownerId, advance);
    });

    it('between common plans keeps the chosen listings', async () => {
        const { ownerId, ask } = await ownerWithCrossing({ [LISTINGS]: 2 });
        const listings = await commonListings(ownerId, 4);
        const { authorizationId } = await ask({ [LISTINGS]: listings.slice(2) });

        await authorize(authorizationId);

        expect(await Promise.all(listings.map(listingStatus))).toEqual([
            UNPUBLISHED_BY_BILLING,
            UNPUBLISHED_BY_BILLING,
            PUBLISHED,
            PUBLISHED
        ]);
        await expectStable(ownerId, advance);
    });

    it('ignores a chosen one deleted, hidden or no longer theirs: the oldest stays (AC-16.5)', async () => {
        const { ownerId, ask } = await ownerWithCrossing({ [COMPLEX]: 4 });
        const { published } = await agedUnits({ ownerId, published: 7 });
        const sold = await agedUnits({ ownerId, published: 1 });
        const { id: buyerId } = await createOwner();
        const [, , , hidden = '', deleted = '', , valid = ''] = published;
        const { authorizationId } = await ask({
            [COMPLEX]: [hidden, deleted, valid, ...sold.published]
        });
        const change = (id: string, values: Partial<typeof accommodationUnits.$inferInsert>) =>
            getDb().update(accommodationUnits).set(values).where(eq(accommodationUnits.id, id));
        await change(hidden, { status: 'DRAFT' });
        await change(deleted, { deletedAt: START });
        await getDb()
            .update(accommodations)
            .set({ ownerId: buyerId })
            .where(eq(accommodations.id, sold.listingId));
        const foreignBefore = await unitsOf(buyerId);

        await authorize(authorizationId);

        const rows = new Map((await unitsOf(ownerId)).map((row) => [row.id, row.status]));
        // The valid one stays, and the three places left go to the oldest.
        expect(published.map((id) => rows.get(id))).toEqual([
            'PUBLISHED',
            'PUBLISHED',
            'PUBLISHED',
            'DRAFT',
            'PUBLISHED',
            'STORED',
            'PUBLISHED'
        ]);
        expect(await unitsOf(buyerId)).toEqual(foreignBefore);
        await expectStable(ownerId, advance);
    });

    it('a repeated notice does not undo what the owner changed later', async () => {
        const { ownerId, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 4 });
        const { authorizationId } = await ask({ [COMPLEX]: published.slice(2) });
        const { deliver } = await authorize(authorizationId);
        const move = (ids: readonly string[], status: 'PUBLISHED' | 'STORED') =>
            getDb()
                .update(accommodationUnits)
                .set({ status, storedAt: status === 'STORED' ? clock.now() : null })
                .where(inArray(accommodationUnits.id, [...ids]));
        await move(published.slice(2), 'STORED');
        await move(published.slice(0, 2), 'PUBLISHED');

        await deliver();

        expect(step.runs).toBe(1);
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(published.slice(0, 2)));
    });

    it('the plan changes even if the step fails, and the oldest stay', async () => {
        const { ownerId, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 4 });
        const { subscriptionId, authorizationId } = await ask({ [COMPLEX]: published.slice(2) });
        step.before = async () => {
            throw new Error('step failed');
        };

        await authorize(authorizationId);

        expect(step.runs).toBe(1);
        expect(await statusOf(subscriptionId)).toBe('ACTIVE');
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(published.slice(0, 2)));
        await expectStable(ownerId, advance);
    });

    it('an abandoned checkout changes nothing, and its choice is never applied', async () => {
        const { ownerId, predecessorId, ask } = await ownerWithCrossing({
            [COMPLEX]: 2,
            [LISTINGS]: 1
        });
        const { published } = await agedUnits({ ownerId, published: 4 });
        const listings = await commonListings(ownerId, 2);
        const before = await contentOf(ownerId);
        const { subscriptionId } = await ask({
            [COMPLEX]: published.slice(2),
            [LISTINGS]: listings.slice(1)
        });
        clock.advance({ ms: 4 * DAY });

        await runWindowCron();

        expect(await statusOf(subscriptionId)).toBe('ABANDONED');
        expect(await statusOf(predecessorId)).toBe('ACTIVE');
        expect(await contentOf(ownerId)).toEqual(before);
        await expectStable(ownerId, advance);
        expect(step.runs).toBe(0);
    });
});

describe('the route', () => {
    it('refuses a bad choice with 422, without a provider call or a successor', async () => {
        const { ownerId, predecessorId, post } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 5 });
        const calls = server.requests().length;

        const response = await post({ [COMPLEX]: published.slice(0, 3) });

        expect(response.status).toBe(422);
        expect((await response.json()).error).toMatchObject({
            code: 'KEEP_SELECTION_INVALID',
            details: { limitKey: COMPLEX, reason: 'OVER_LIMIT' }
        });
        expect(server.requests()).toHaveLength(calls);
        expect(
            await getDb()
                .select({ id: subscriptions.id })
                .from(subscriptions)
                .where(eq(subscriptions.userId, ownerId))
        ).toEqual([{ id: predecessorId }]);
    });

    it('never answers the stored choice', async () => {
        const { ownerId, headers, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 4 });
        const chosen = published.slice(2);
        const { text, authorizationId } = await ask({ [COMPLEX]: chosen });
        const mine = async () => {
            const response = await app.request('/api/v1/protected/billing-subscription', {
                headers
            });
            const body = await response.text();
            expect(response.status, body).toBe(200);
            return body;
        };
        const answers = [text, await mine()];
        await authorize(authorizationId);
        answers.push(await mine());

        for (const answer of answers) {
            expect(answer).not.toMatch(/keep_?selection/i);
            for (const id of chosen) expect(answer).not.toContain(id);
        }
    });
});
