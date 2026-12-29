import { randomUUID } from 'node:crypto';
import {
    billingOptions,
    eq,
    getDb,
    permanentGrants,
    permanentGrantVerticals,
    plans,
    planVersions,
    subscriptions,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
    driftChild,
    seedAgreement
} from '../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { initApp } from '../../src/app';
import { injectClock } from '../../src/utils/clock';
import { validateApiEnv } from '../../src/utils/env';
import { testDb } from '../e2e/setup/test-database';
import { cleanGrantCoverageFixtures } from './billing-subscription/grant-coverage-fixtures';
import { ensurePublicationCatalog } from './listing-publication/publication-routes.helpers';

const route = '/api/v1/protected/billing-subscription/pricing-situation';
const now = new Date('2026-10-10T12:00:00.000Z');
const clock = { now: () => now };

/** A sellable plan/version/option pair, optionally inheriting tourist VIP. */
async function option(vertical: string, inheritsTouristVip = false) {
    const db = getDb();
    const [plan] = await db
        .insert(plans)
        .values({
            vertical,
            slug: `agreement-situation-${randomUUID()}`,
            name: 'Agreement situation plan'
        })
        .returning({ id: plans.id });
    if (!plan) throw new Error('Expected plan');
    const [version] = await db
        .insert(planVersions)
        .values({
            planId: plan.id,
            vertical,
            rank: Math.floor(Math.random() * 1_000_000_000) + 1,
            sellable: true,
            current: true,
            trialDays: 14,
            allowsPause: false,
            inheritsTouristVip
        })
        .returning({ id: planVersions.id });
    if (!version) throw new Error('Expected plan version');
    const [billingOption] = await db
        .insert(billingOptions)
        .values({
            planVersionId: version.id,
            cycle: 'monthly',
            amount: 100000,
            currency: 'ARS'
        })
        .returning({ id: billingOptions.id });
    if (!billingOption) throw new Error('Expected billing option');
    return { planVersionId: version.id, billingOptionId: billingOption.id };
}

/** A live permanent grant anchored on a fresh accommodation plan. */
async function grantTo(userId: string) {
    const signer = crypto.randomUUID();
    await getDb()
        .insert(users)
        .values({
            id: signer,
            email: `agreement-grant-signer-${randomUUID()}@example.test`,
            displayName: 'Grant signer',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .onConflictDoNothing();
    const anchored = await option('accommodation');
    const [version] = await getDb()
        .select({ planId: planVersions.planId })
        .from(planVersions)
        .where(eq(planVersions.id, anchored.planVersionId));
    if (!version) throw new Error('Expected anchored version');
    const [grant] = await getDb()
        .insert(permanentGrants)
        .values({
            beneficiaryUserId: userId,
            grantedBy: signer,
            includesAddons: false,
            reason: 'HOS-3443 pricing situation',
            affectedSubscriptionIds: []
        })
        .returning({ id: permanentGrants.id });
    if (!grant) throw new Error('Expected grant');
    await getDb().insert(permanentGrantVerticals).values({
        permanentGrantId: grant.id,
        vertical: 'accommodation',
        planId: version.planId,
        floorPlanVersionId: anchored.planVersionId
    });
    return anchored;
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

const app = initApp({
    clock,
    paymentProvider: new FakePaymentProvider({ clock, idNamespace: randomUUID() })
});
async function read(userId: string, vertical: string) {
    const response = await app.request(`${route}/${vertical}`, { headers: headers(userId) });
    return { response, body: await response.json() };
}

describe('HOS-3443 pricing situation reports a live agreement child', () => {
    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
        injectClock({ clock });
        await ensurePublicationCatalog(VerticalEnum.ACCOMMODATION);
    });

    afterAll(async () => {
        await testDb.clean();
        await testDb.teardown();
    });

    afterEach(cleanGrantCoverageFixtures);

    it('answers AGREEMENT with PENDING_AUTHORIZATION exactly when the child is', async () => {
        const agreement = await seedAgreement({
            tx: getDb(),
            lines: [{ vertical: 'accommodation' }],
            state: 'PENDING',
            paymentMethod: 'CARD'
        });
        const result = await read(agreement.userId, 'accommodation');
        expect(result.response.status).toBe(200);
        expect(result.body.data).toEqual({
            situation: 'AGREEMENT',
            agreementId: agreement.agreementId,
            agreementState: 'PENDING_AUTHORIZATION',
            paymentMethod: 'CARD'
        });
    });

    it('answers INCLUDED for every other live child status', async () => {
        for (const state of ['ACTIVE', 'GRACE', 'SUSPENDED', 'CANCEL_SCHEDULED'] as const) {
            const agreement = await seedAgreement({
                tx: getDb(),
                lines: [{ vertical: 'accommodation' }],
                state,
                paymentMethod: 'CARD'
            });
            const result = await read(agreement.userId, 'accommodation');
            expect(result.response.status).toBe(200);
            expect(result.body.data).toEqual({
                situation: 'AGREEMENT',
                agreementId: agreement.agreementId,
                agreementState: 'INCLUDED',
                paymentMethod: 'CARD'
            });
        }
    });

    it('answers INCLUDED for a PAUSED live child', async () => {
        const agreement = await seedAgreement({
            tx: getDb(),
            lines: [{ vertical: 'accommodation' }],
            state: 'ACTIVE',
            paymentMethod: 'CARD'
        });
        const childId = agreement.childIds[0];
        if (!childId) throw new Error('Expected agreement child');
        await driftChild({ tx: getDb(), childId, status: 'PAUSED' });
        const result = await read(agreement.userId, 'accommodation');
        expect(result.response.status).toBe(200);
        expect(result.body.data).toEqual({
            situation: 'AGREEMENT',
            agreementId: agreement.agreementId,
            agreementState: 'INCLUDED',
            paymentMethod: 'CARD'
        });
    });

    it('carries the agreement version payment method (MANUAL)', async () => {
        const agreement = await seedAgreement({
            tx: getDb(),
            lines: [{ vertical: 'accommodation' }],
            state: 'PENDING',
            paymentMethod: 'MANUAL'
        });
        const result = await read(agreement.userId, 'accommodation');
        expect(result.response.status).toBe(200);
        expect(result.body.data).toEqual({
            situation: 'AGREEMENT',
            agreementId: agreement.agreementId,
            agreementState: 'PENDING_AUTHORIZATION',
            paymentMethod: 'MANUAL'
        });
    });

    it('wins over a live permanent grant in the same vertical', async () => {
        const agreement = await seedAgreement({
            tx: getDb(),
            lines: [{ vertical: 'accommodation' }],
            state: 'ACTIVE',
            paymentMethod: 'CARD'
        });
        await grantTo(agreement.userId);
        const result = await read(agreement.userId, 'accommodation');
        expect(result.response.status).toBe(200);
        expect(result.body.data).toEqual({
            situation: 'AGREEMENT',
            agreementId: agreement.agreementId,
            agreementState: 'INCLUDED',
            paymentMethod: 'CARD'
        });
    });

    it('yields to inherited tourist VIP on the tourist vertical', async () => {
        const agreement = await seedAgreement({
            tx: getDb(),
            lines: [{ vertical: 'tourist' }],
            state: 'ACTIVE',
            paymentMethod: 'CARD'
        });
        const title = await option('accommodation', true);
        const [titleRow] = await getDb()
            .insert(subscriptions)
            .values({
                userId: agreement.userId,
                vertical: 'accommodation',
                planVersionId: title.planVersionId,
                billingOptionId: title.billingOptionId,
                paymentMethod: 'CARD',
                status: 'ACTIVE',
                class: 'PRINCIPAL'
            })
            .returning({ id: subscriptions.id });
        if (!titleRow) throw new Error('Expected inherited title');
        const result = await read(agreement.userId, 'tourist');
        expect(result.response.status).toBe(200);
        expect(result.body.data).toEqual({ situation: 'TOURIST_VIP_INHERITED' });
    });

    it('a customer without an agreement gets the same answer as before', async () => {
        const userId = crypto.randomUUID();
        await getDb()
            .insert(users)
            .values({
                id: userId,
                email: `agreement-none-${randomUUID()}@example.test`,
                displayName: 'No agreement',
                emailVerified: true,
                lifecycleState: 'ACTIVE'
            });
        const result = await read(userId, 'accommodation');
        expect(result.response.status).toBe(200);
        expect(result.body.data).toEqual({ situation: 'FIRST_USE', trialDays: 30 });
    });

    it('a terminated agreement does not count: the child is not live', async () => {
        const agreement = await seedAgreement({
            tx: getDb(),
            lines: [{ vertical: 'accommodation' }],
            state: 'CANCELLED',
            paymentMethod: 'CARD'
        });
        const result = await read(agreement.userId, 'accommodation');
        expect(result.response.status).toBe(200);
        expect(result.body.data).toEqual({ situation: 'FIRST_USE', trialDays: 30 });
    });

    it("an agreement in one vertical does not mask another vertical's situation", async () => {
        const agreement = await seedAgreement({
            tx: getDb(),
            lines: [{ vertical: 'venue' }],
            state: 'ACTIVE',
            paymentMethod: 'CARD'
        });
        const result = await read(agreement.userId, 'accommodation');
        expect(result.response.status).toBe(200);
        expect(result.body.data).toEqual({ situation: 'FIRST_USE', trialDays: 30 });
    });
});
