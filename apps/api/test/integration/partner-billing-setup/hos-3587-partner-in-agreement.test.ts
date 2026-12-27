/** HOS-3587 (AC-7.6): action 6 is refused, by card and manual, when an agreement covers Partner. */
import { randomUUID } from 'node:crypto';
import {
    billingOptions,
    domainEvent,
    eq,
    getDb,
    inArray,
    partners,
    plans,
    planVersions,
    subscriptions
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from '../../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { nextPlanVersionRank } from '../../../../../packages/service-core/test/integration/services/support/plan-version-rank';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { actorHeaders } from '../billing-subscription/manual-payment-route-fixtures';
import {
    routeClock,
    routeFake,
    spyingProvider
} from '../billing-subscription/revocation-route-fixtures';
import { ensureBillingDeadlineVersion1 } from '../helpers/billing-deadline-version.js';

const clock = routeClock();
const { provider, calls } = spyingProvider(routeFake(clock));

const seededUsers: string[] = [];
const seededVersions: string[] = [];

async function fixture(state: 'PENDING' | 'ACTIVE') {
    const db = getDb();
    const agreement = await db.transaction((tx) =>
        seedAgreement({ tx, state, lines: [{ vertical: 'partner' }] })
    );
    seededUsers.push(agreement.userId);
    const partnerId = randomUUID();
    await db.insert(partners).values({
        id: partnerId,
        slug: `hos3587-${partnerId}`,
        name: 'Partner in agreement',
        type: 'business',
        description: 'HOS-3587 fixture',
        ownerUserId: agreement.userId
    });
    const planId = randomUUID();
    const planVersionId = randomUUID();
    await db
        .insert(plans)
        .values({ id: planId, vertical: 'partner', slug: `hos3587-${planId}`, name: 'Gold' });
    await db.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical: 'partner',
        rank: nextPlanVersionRank(),
        sellable: true,
        current: true,
        trialDays: 0,
        allowsPause: false,
        paymentMethods: ['CARD', 'MANUAL']
    });
    seededVersions.push(planVersionId);
    const [option] = await db
        .insert(billingOptions)
        .values({ planVersionId, cycle: 'monthly', amount: 3000000, currency: 'ARS' })
        .returning({ id: billingOptions.id });
    if (!option) throw new Error('Expected option');
    return { agreement, partnerId, billingOptionId: option.id };
}

describe('action 6 on a Partner an agreement covers', () => {
    let app: ReturnType<typeof initApp>;
    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        await testDb.setup();
        validateApiEnv();
        app = initApp({ clock, paymentProvider: provider });
    });
    beforeEach(async () => {
        calls.length = 0;
        await ensureBillingDeadlineVersion1();
    });
    afterAll(async () => {
        await getDb()
            .update(planVersions)
            .set({ current: false })
            .where(inArray(planVersions.id, seededVersions));
        await getDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(inArray(subscriptions.userId, seededUsers));
        await testDb.teardown();
        vi.unstubAllEnvs();
    });

    it.each([
        ['CARD', 'ACTIVE'],
        ['MANUAL', 'ACTIVE'],
        ['CARD', 'PENDING'],
        ['MANUAL', 'PENDING']
    ] as const)('refuses %s with a %s agreement, writing nothing', async (paymentMethod, state) => {
        const { agreement, partnerId, billingOptionId } = await fixture(state);

        const response = await app.request(`/api/v1/admin/partners/${partnerId}/billing-setup`, {
            method: 'POST',
            headers: actorHeaders(randomUUID(), [PermissionEnum.PARTNER_CONFIGURE_BILLING]),
            body: JSON.stringify({
                billingOptionId,
                paymentMethod,
                reason: 'Alta de prueba',
                confirm: true
            })
        });

        expect(response.status, await response.clone().text()).toBe(409);
        expect((await response.json()).error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'VERTICAL_IN_AGREEMENT'
        });
        const rows = await getDb()
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .where(eq(subscriptions.userId, agreement.userId));
        expect(rows).toHaveLength(2);
        const events = await getDb()
            .select({ id: domainEvent.id })
            .from(domainEvent)
            .where(eq(domainEvent.entityId, partnerId));
        expect(events).toEqual([]);
        expect(calls).toEqual([]);
    });
});
