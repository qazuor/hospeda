import { randomUUID } from 'node:crypto';
import {
    billingOptions,
    emailOutbox,
    eq,
    getDb,
    plans,
    planVersions,
    providerLinks,
    subscriptions,
    users
} from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from '../../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { ensureBillingDeadlineVersion1 } from '../helpers/billing-deadline-version.js';

const root = '/api/v1/protected/billing/subscriptions';
const now = new Date('2026-10-08T20:00:00.000Z');
const clock = { now: () => now };

async function fixture() {
    const db = getDb();
    const [user] = await db
        .insert(users)
        .values({
            email: `hos4525-${randomUUID()}@example.test`,
            displayName: 'HOS-4525 user',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning();
    if (!user) throw new Error('No user');
    const [plan] = await db
        .insert(plans)
        .values({
            vertical: 'accommodation',
            slug: `hos4525-${randomUUID()}`,
            name: 'HOS-4525 plan'
        })
        .returning();
    if (!plan) throw new Error('No plan');
    const [version] = await db
        .insert(planVersions)
        .values({
            planId: plan.id,
            vertical: 'accommodation',
            rank: Math.floor(Math.random() * 100000000) + 1000,
            sellable: true,
            current: true,
            trialDays: 0,
            allowsPause: false
        })
        .returning();
    if (!version) throw new Error('No version');
    const createOption = async (cycle: 'monthly' | 'annual', amount: number) => {
        const [option] = await db
            .insert(billingOptions)
            .values({
                planVersionId: version.id,
                cycle,
                amount,
                currency: 'ARS'
            })
            .returning();
        if (!option) throw new Error(`No ${cycle} option`);
        return option;
    };
    return {
        user,
        monthly: await createOption('monthly', 100000),
        annual: await createOption('annual', 1000000)
    };
}

function headers(userId: string) {
    return {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        'x-mock-actor-id': userId,
        'x-mock-actor-role': 'USER',
        'x-mock-actor-permissions': '[]'
    };
}

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
});
beforeEach(ensureBillingDeadlineVersion1);
afterAll(async () => testDb.teardown());

describe('HOS-4525 pending attempt check API', () => {
    it('leaves an agreement payer and every child untouched and hides them from another owner', async () => {
        const f = await getDb().transaction((tx) => seedAgreement({ tx, state: 'PENDING' }));
        const fake = new FakePaymentProvider({ idNamespace: randomUUID(), clock });
        const read = vi.spyOn(fake, 'readAuthorization');
        const app = initApp({ clock, paymentProvider: fake });
        const before = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.userId, f.userId));
        for (const id of [f.payerId, ...f.childIds]) {
            const request = (userId: string) =>
                app.request(`${root}/${id}/pending-attempt-check`, {
                    method: 'POST',
                    headers: headers(userId)
                });
            const own = await request(f.userId);
            expect(own.status).toBe(200);
            expect((await own.json()).data).toEqual({ subscriptionId: id, outcome: 'OPEN' });
            const foreign = await request(randomUUID());
            expect(foreign.status).toBe(404);
            expect((await foreign.json()).error.code).toBe('NOT_FOUND');
        }
        expect(read).not.toHaveBeenCalled();
        expect(
            await getDb().select().from(subscriptions).where(eq(subscriptions.userId, f.userId))
        ).toEqual(before);
        expect(
            await getDb()
                .select()
                .from(emailOutbox)
                .where(eq(emailOutbox.recipientUserId, f.userId))
        ).toHaveLength(0);
    });

    async function pendingSignup() {
        const { user, monthly, annual } = await fixture();
        const fake = new FakePaymentProvider({
            idNamespace: randomUUID(),
            clock,
            honestAbout: [{ lie: 'M1', why: 'exercise an applied creation' }]
        });
        const app = initApp({ clock, paymentProvider: fake });
        const start = (billingOptionId: string) =>
            app.request(root, {
                method: 'POST',
                headers: headers(user.id),
                body: JSON.stringify({
                    billingOptionId,
                    payerEmail: `payer-${randomUUID()}@example.test`
                })
            });
        const signup = await start(monthly.id);
        expect(signup.status).toBe(201);
        const { subscriptionId } = (await signup.json()).data as { subscriptionId: string };
        const [link] = await getDb()
            .select()
            .from(providerLinks)
            .where(eq(providerLinks.subscriptionId, subscriptionId));
        if (!link) throw new Error('No provider link');
        const check = (as: Record<string, string> = headers(user.id)) =>
            app.request(`${root}/${subscriptionId}/pending-attempt-check`, {
                method: 'POST',
                headers: as
            });
        const statusOf = async () => {
            const [row] = await getDb()
                .select({ status: subscriptions.status })
                .from(subscriptions)
                .where(eq(subscriptions.id, subscriptionId));
            return row?.status;
        };
        return { user, annual, fake, start, subscriptionId, link, check, statusOf };
    }

    it('answers OPEN, then CLOSED once the provider cancelled it, and lets a new signup start', async () => {
        const seed = await pendingSignup();
        const open = await seed.check();
        expect(open.status).toBe(200);
        expect((await open.json()).data).toEqual({
            subscriptionId: seed.subscriptionId,
            outcome: 'OPEN'
        });
        expect(await seed.statusOf()).toBe('PENDING_AUTHORIZATION');

        await seed.fake.cancel({ authorizationId: seed.link.providerId });
        for (const attempt of [1, 2]) {
            const closed = await seed.check();
            expect(closed.status, `attempt ${attempt}`).toBe(200);
            expect((await closed.json()).data.outcome).toBe('CLOSED');
        }
        expect(await seed.statusOf()).toBe('CHARGE_DECLINED');
        const mails = await getDb()
            .select({ template: emailOutbox.template })
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, seed.user.id));
        expect(
            mails.filter(({ template }) => template === 'billing.attempt-not-completed')
        ).toHaveLength(1);
        expect((await seed.start(seed.annual.id)).status).toBe(201);
    });

    it('answers PROCESSING when authorized, and CHANGED once closed another way', async () => {
        const seed = await pendingSignup();
        await seed.fake.approve({ authorizationId: seed.link.providerId });
        expect((await (await seed.check()).json()).data.outcome).toBe('PROCESSING');
        expect(await seed.statusOf()).toBe('PENDING_AUTHORIZATION');
        await getDb()
            .update(subscriptions)
            .set({ status: 'ABANDONED' })
            .where(eq(subscriptions.id, seed.subscriptionId));
        expect((await (await seed.check()).json()).data.outcome).toBe('CHANGED');
    });

    it('answers 404 to another person and 503 when the provider cannot be read', async () => {
        const seed = await pendingSignup();
        const stranger = await seed.check(headers((await fixture()).user.id));
        expect(stranger.status).toBe(404);
        expect((await stranger.json()).error.code).toBe('NOT_FOUND');

        vi.spyOn(seed.fake, 'readAuthorization').mockRejectedValueOnce(
            new PaymentProviderError({
                code: 'UNAVAILABLE',
                capability: 'read',
                message: 'down'
            })
        );
        const down = await seed.check();
        expect(down.status).toBe(503);
        expect((await down.json()).error).toMatchObject({
            code: 'SERVICE_UNAVAILABLE',
            reason: 'PROVIDER_UNAVAILABLE'
        });
        expect(await seed.statusOf()).toBe('PENDING_AUTHORIZATION');
    });
});
