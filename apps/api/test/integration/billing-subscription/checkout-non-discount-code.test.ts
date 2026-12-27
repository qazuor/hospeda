/**
 * HOS-3104 review M1: a code typed at checkout that exists but is not a
 * `DISCOUNT` (a `TRIAL_EXTENSION`) is refused like an unknown code: 404
 * `NOT_FOUND` with reason `PROMO_CODE_NOT_FOUND`, never a 500, and no pending
 * attempt and no provider authorization are created.
 */
import {
    billingOptions,
    eq,
    getDb,
    plans,
    planVersions,
    promoCodes,
    subscriptions,
    users
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { ensureBillingDeadlineVersion1 } from '../helpers/billing-deadline-version.js';

const path = '/api/v1/protected/billing/subscriptions';
const clock = { now: () => new Date('2026-10-08T20:00:00.000Z') };

async function fixture() {
    await ensureBillingDeadlineVersion1();
    const db = getDb();
    const [user] = await db
        .insert(users)
        .values({
            email: `non-discount-${crypto.randomUUID()}@example.test`,
            displayName: 'Non-discount code user',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning();
    if (!user) throw new Error('No user');
    const [plan] = await db
        .insert(plans)
        .values({
            vertical: 'accommodation',
            family: 'SINGLE',
            slug: `non-discount-${crypto.randomUUID()}`,
            name: 'Basic'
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
    const [option] = await db
        .insert(billingOptions)
        .values({ planVersionId: version.id, cycle: 'monthly', amount: 100000, currency: 'ARS' })
        .returning();
    if (!option) throw new Error('No option');
    const [code] = await db
        .insert(promoCodes)
        .values({
            code: `TRIAL-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
            effectKind: 'TRIAL_EXTENSION',
            extensionDays: 5,
            discountKind: null,
            value: null,
            allVerticals: true,
            verticals: null,
            totalQuota: null,
            validFrom: new Date('2026-01-01T00:00:00.000Z'),
            validUntil: null,
            stackable: false,
            usableWithAnotherActive: false
        })
        .returning();
    if (!code) throw new Error('No code');
    return { user, option, code };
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

describe('HOS-3104 review M1: a non-discount code at checkout', () => {
    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
    });
    afterEach(async () => testDb.clean());
    afterAll(async () => testDb.teardown());

    it('answers 404 PROMO_CODE_NOT_FOUND for a TRIAL_EXTENSION code and starts nothing', async () => {
        // Arrange
        const { user, option, code } = await fixture();
        const fake = new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() });
        const authorize = vi.spyOn(fake, 'authorize');
        const app = initApp({ clock, paymentProvider: fake });

        // Act
        const response = await app.request(path, {
            method: 'POST',
            headers: headers(user.id),
            body: JSON.stringify({
                billingOptionId: option.id,
                payerEmail: 'payer@example.test',
                promoCode: code.code
            })
        });

        // Assert
        expect(response.status).toBe(404);
        const body = (await response.json()) as { error: { code: string; reason?: string } };
        expect(body.error.code).toBe('NOT_FOUND');
        expect(body.error.reason).toBe('PROMO_CODE_NOT_FOUND');
        expect(authorize).not.toHaveBeenCalled();
        expect(
            await getDb().select().from(subscriptions).where(eq(subscriptions.userId, user.id))
        ).toEqual([]);
    });
});
