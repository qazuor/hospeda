/**
 * HOS-55: the category of a plan in the public and CRM catalogs, and the six complex and hotel
 * plans the seed delivers hidden: absent from every reader and not purchasable (AC-14.4). Once on
 * sale, buying one with a live common plan is a plan change, never a second subscription (AC-14.6).
 */
import {
    billingOptions,
    type DrizzleClient,
    emailOutbox,
    eq,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    providerLinks,
    sql,
    subscriptions
} from '@repo/db';
import { MercadoPagoPaymentProvider } from '@repo/payments';
import { FAKE_NOTICE_DELAY_MS, FakePaymentProvider } from '@repo/payments/fake';
import { type FakeProviderServer, startFakeProviderServer } from '@repo/payments/fake-server';
import {
    IntegrationCatalogSchema,
    PermissionEnum,
    PublicPlanCatalogResponseSchema,
    SubscriptionPlanChangeResponseSchema
} from '@repo/schemas';
import { type Actor, buildIntegrationCatalog } from '@repo/service-core';
import { createAdjustableClock } from '@repo/test-clock';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { UNIT_PLANS } from '../../../../../packages/seed/src/catalog/unit-plans';
import { up } from '../../../../../packages/seed/src/data-migrations/0259-hos55-unit-plans-hidden';
import type { SeedMigrationCtx } from '../../../../../packages/seed/src/data-migrations/types';
import { initApp } from '../../../src/app';
import { getPlanPricesTool } from '../../../src/mcp/tools/plan/get-plan-prices';
import { runTool } from '../../../src/mcp/tools/run-tool';
import { beforeCancelNotice } from '../../../src/routes/billing-subscription/before-cancel-notice';
import {
    readCurrentTrialPlanDays,
    readSellablePlans
} from '../../../src/routes/plan-catalog/public/read-sellable-catalog';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { injectPaymentProvider } from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders, seedUser } from '../billing-subscription/revocation-route-fixtures';
import {
    startPlanChangeScenario,
    withCompositionRollback
} from '../billing-subscription/succession-wiring-fixtures';
import { ensureBillingDeadlineVersion1 } from '../helpers/billing-deadline-version.js';
import { restoreProductionPlanCatalog } from './plan-publication.helpers.js';

const UNIT_VERSION_IDS = UNIT_PLANS.map(({ versionId }) => versionId);
const UNIT_KEYS = ['max_complex_units', 'max_hotel_rooms', 'max_photos_per_unit'];
const COMPLEX = UNIT_PLANS.find(({ slug }) => slug === 'complejo-basico');
const COMMON_SLUGS = ['owner-basico', 'owner-pro', 'owner-premium'];
const SIGNUP_PATH = '/api/v1/protected/billing/subscriptions';
const changePath = (id: string) => `/api/v1/protected/billing-subscription/${id}/plan-change`;

const clock = createAdjustableClock({ start: new Date('2026-10-05T12:00:00.000Z') });
const fake = new FakePaymentProvider({
    idNamespace: crypto.randomUUID(),
    clock,
    honestAbout: [{ lie: 'M1', why: 'fixture signup' }]
});
/** Signs the notices of the fake provider; generated on every run. */
const noticeKey = crypto.randomUUID();
let server: FakeProviderServer;
let provider: MercadoPagoPaymentProvider;
let app: ReturnType<typeof initApp>;
let userId: string;

/** Runs the real data-migration, as the seed runner does: in one transaction. */
const deliverHiddenPlans = (tx: DrizzleClient) => up({ db: tx } as unknown as SeedMigrationCtx);

/** Gives every unit plan a monthly option, as the owner will from the admin. */
const priceUnitPlans = (tx: DrizzleClient) =>
    tx
        .insert(billingOptions)
        .values(
            UNIT_VERSION_IDS.map((planVersionId) => ({
                planVersionId,
                cycle: 'monthly',
                amount: 300000,
                currency: 'ARS'
            }))
        )
        .returning({ id: billingOptions.id, planVersionId: billingOptions.planVersionId });

/** Puts the unit plans on sale; a published version is immutable, so the triggers step aside. */
async function launchUnitPlans(tx: DrizzleClient): Promise<void> {
    await tx.execute(sql`set local session_replication_role = replica`);
    await tx.execute(sql`update plan_version set sellable = true
        where id in (${sql.join(
            UNIT_VERSION_IDS.map((id) => sql`${id}::uuid`),
            sql`, `
        )})`);
    await tx.execute(sql`set local session_replication_role = origin`);
}

/** An active card subscription to a common plan. */
const commonCustomer = (tx: DrizzleClient) =>
    startPlanChangeScenario(tx, {
        provider,
        clock,
        approve: async (authorizationId) => {
            await fake.approve({ authorizationId });
        }
    });

/**
 * An app wired to the fake provider. `initApp()` without it injects the default provider for the
 * whole process, and the next plan change would call the real Mercado Pago.
 */
const fakeApp = () => initApp({ clock, paymentProvider: provider });

/** Reads the public route with a fresh app, so no cached response answers. */
async function publicCatalog(vertical: string) {
    const response = await fakeApp().request(`/api/v1/public/plan-catalog?vertical=${vertical}`, {
        headers: { 'user-agent': 'vitest' }
    });
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json()).data;
}

async function crmPlans(vertical: string) {
    const { catalog } = await buildIntegrationCatalog({
        now: new Date('2026-12-01T10:00:00.000Z'),
        readers: { readSellablePlans, readCurrentTrialPlanDays }
    });
    return (
        IntegrationCatalogSchema.parse(catalog).verticals.find(
            (entry) => entry.vertical === vertical
        )?.plans ?? []
    );
}

async function mcpSlugs(): Promise<readonly string[]> {
    const outcome = await runTool({
        definition: getPlanPricesTool,
        actor: {
            id: userId,
            roles: ['HOST'],
            permissions: [],
            emailVerified: true
        } as unknown as Actor,
        input: { vertical: 'accommodation' },
        context: { channel: 'whatsapp' }
    });
    if (!outcome.ok) throw new Error(JSON.stringify(outcome));
    return (outcome.data as { plans: { slug: string }[] }).plans.map(({ slug }) => slug);
}

const post = (path: string, actorId: string, billingOptionId: string) =>
    app.request(path, {
        method: 'POST',
        headers: actorHeaders({ id: actorId, role: 'USER', permissions: [] }),
        body: JSON.stringify({ billingOptionId, payerEmail: 'payer@example.test' })
    });

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    process.env.HOSPEDA_MERCADO_PAGO_WEBHOOK_SECRET = noticeKey;
    await testDb.setup();
    validateApiEnv();
    server = await startFakeProviderServer({ provider: fake, clock });
    provider = new MercadoPagoPaymentProvider({
        clock,
        baseUrl: server.url,
        accessToken: 'test-token'
    });
    injectClock({ clock });
    injectPaymentProvider({ provider });
    app = fakeApp();
    await restoreProductionPlanCatalog();
    await ensureBillingDeadlineVersion1();
    userId = await seedUser('hos55-unit-plans');
});

afterAll(async () => {
    await restoreProductionPlanCatalog();
    await server.close();
    await testDb.teardown();
});

describe('the hidden complex and hotel plans (AC-14.4)', () => {
    it('leaves every plan reader answering what it answered without them', async () => {
        const read = async () => ({
            public: await publicCatalog('accommodation'),
            crm: await crmPlans('accommodation'),
            mcp: await mcpSlugs()
        });
        const before = await read();

        await withCompositionRollback(async (tx) => {
            const result = await deliverHiddenPlans(tx);
            await priceUnitPlans(tx);

            expect(result.counts).toMatchObject({ plansCreated: 6 });
            expect(await read()).toEqual(before);
        });
        expect(before.mcp).toEqual(COMMON_SLUGS);
        const limitKeys = before.public.plans.flatMap((plan: { limits: object }) =>
            Object.keys(plan.limits)
        );
        expect(limitKeys.filter((key: string) => UNIT_KEYS.includes(key))).toEqual([]);
    });

    it('never offers them as the destination of a plan change', async () => {
        await withCompositionRollback(async (tx) => {
            await deliverHiddenPlans(tx);
            await priceUnitPlans(tx);
            const row = await commonCustomer(tx);

            const response = await app.request(
                `/api/v1/admin/billing-subscription/${row.subscriptionId}/plan-change-options`,
                {
                    headers: actorHeaders({
                        id: userId,
                        role: 'SUPER_ADMIN',
                        permissions: [
                            PermissionEnum.ACCESS_PANEL_ADMIN,
                            PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN
                        ]
                    })
                }
            );

            expect(response.status, await response.clone().text()).toBe(200);
            const slugs: readonly string[] = (await response.json()).data.options.map(
                ({ planSlug }: { planSlug: string }) => planSlug
            );
            expect(slugs).toEqual(expect.arrayContaining(COMMON_SLUGS));
            expect(slugs.filter((slug) => UNIT_PLANS.some((plan) => plan.slug === slug))).toEqual(
                []
            );
        });
    });

    it('refuses to buy one by the id of its option, as a signup and as a plan change', async () => {
        await withCompositionRollback(async (tx) => {
            await deliverHiddenPlans(tx);
            const options = await priceUnitPlans(tx);
            const row = await commonCustomer(tx);
            const authorize = vi.spyOn(provider, 'authorize');

            expect(options).toHaveLength(6);
            for (const { id } of options) {
                const signup = await post(SIGNUP_PATH, userId, id);
                const change = await post(changePath(row.subscriptionId), row.userId, id);

                // Each route keeps the status it gives any plan that is not for sale.
                for (const [response, status] of [
                    [signup, 422],
                    [change, 400]
                ] as const) {
                    expect(response.status, await response.clone().text()).toBe(status);
                    expect((await response.json()).error.reason).toBe('PLAN_NOT_FOR_SALE');
                }
            }

            expect(authorize).not.toHaveBeenCalled();
            authorize.mockRestore();
            expect(
                await tx
                    .select()
                    .from(subscriptions)
                    .where(inArray(subscriptions.planVersionId, UNIT_VERSION_IDS))
            ).toEqual([]);
        });
    });
});

describe('the category in the catalogs', () => {
    it('names the category of every accommodation plan on sale and none on the floor', async () => {
        await withCompositionRollback(async (tx) => {
            await deliverHiddenPlans(tx);
            await launchUnitPlans(tx);

            const catalog = await publicCatalog('accommodation');
            const crm = await crmPlans('accommodation');

            const expected = {
                ...Object.fromEntries(COMMON_SLUGS.map((slug) => [slug, 'SINGLE'])),
                ...Object.fromEntries(UNIT_PLANS.map(({ slug, family }) => [slug, family]))
            };
            expect(
                Object.fromEntries(
                    catalog.plans.map((plan: { slug: string; family: string }) => [
                        plan.slug,
                        plan.family
                    ])
                )
            ).toEqual(expected);
            expect(
                Object.fromEntries(crm.map(({ planSlug, family }) => [planSlug, family]))
            ).toEqual(expected);
            expect(catalog.floor).not.toBeNull();
            expect(catalog.floor).not.toHaveProperty('family');
            expect(PublicPlanCatalogResponseSchema.safeParse(catalog).success).toBe(true);
        });
    });

    it.each(['venue', 'experience'])('has no category in %s', async (vertical) => {
        const catalog = await publicCatalog(vertical);
        const crm = await crmPlans(vertical);

        expect(catalog.plans).toHaveLength(3);
        for (const plan of catalog.plans) expect(plan.family ?? null).toBeNull();
        expect(crm).toHaveLength(3);
        for (const plan of crm) expect(plan).not.toHaveProperty('family');
    });
});

describe('a customer with a common plan who buys a complex one (AC-14.6)', () => {
    it('gets a plan change and never holds two subscriptions of the vertical', async () => {
        await withCompositionRollback(async (tx) => {
            await deliverHiddenPlans(tx);
            const options = await priceUnitPlans(tx);
            await launchUnitPlans(tx);
            const option = options.find(
                ({ planVersionId }) => planVersionId === COMPLEX?.versionId
            );
            if (!option) throw new Error('Complex option missing');
            const row = await commonCustomer(tx);
            const live = async () =>
                (
                    await tx
                        .select()
                        .from(subscriptions)
                        .where(eq(subscriptions.userId, row.userId))
                ).filter(({ status }) =>
                    (LIVE_SUBSCRIPTION_STATUSES as readonly string[]).includes(status)
                );

            const signup = await post(SIGNUP_PATH, row.userId, option.id);
            expect(signup.status, await signup.clone().text()).toBe(409);
            expect((await live()).map(({ id }) => id)).toEqual([row.subscriptionId]);

            server.mercadoPagoDeliveries({ webhookSecret: noticeKey });
            const change = await post(changePath(row.subscriptionId), row.userId, option.id);
            expect(change.status, await change.clone().text()).toBe(200);
            const result = SubscriptionPlanChangeResponseSchema.parse((await change.json()).data);
            if (result.outcome !== 'SUCCESSION') throw new Error(`Got ${result.outcome}`);
            const [link] = await tx
                .select()
                .from(providerLinks)
                .where(eq(providerLinks.subscriptionId, result.subscriptionId));
            if (!link) throw new Error('Successor provider link missing');
            // The old subscription is cancelled once its notice was sent; the mail job is not run here.
            await beforeCancelNotice.beforeCancel({
                subscriptionId: row.subscriptionId,
                userId: row.userId,
                kind: 'SUCCESSION_PREDECESSOR'
            });
            await tx
                .update(emailOutbox)
                .set({ status: 'sent' })
                .where(eq(emailOutbox.recipientUserId, row.userId));
            await fake.approve({ authorizationId: link.providerId });
            clock.advance({ ms: FAKE_NOTICE_DELAY_MS });
            const delivery = server
                .mercadoPagoDeliveries({ webhookSecret: noticeKey })
                .deliveries.find(
                    ({ query }) => new URLSearchParams(query).get('data.id') === link.providerId
                );
            if (!delivery) throw new Error('Successor authorization delivery missing');
            const webhook = await app.request(`/api/v1/webhooks/mercadopago?${delivery.query}`, {
                method: 'POST',
                headers: { 'user-agent': 'vitest', ...delivery.headers },
                body: delivery.body
            });
            expect(webhook.status).toBe(200);

            expect(await live()).toMatchObject([
                {
                    id: result.subscriptionId,
                    status: 'ACTIVE',
                    vertical: 'accommodation',
                    planVersionId: COMPLEX?.versionId
                }
            ]);
        });
    });
});
