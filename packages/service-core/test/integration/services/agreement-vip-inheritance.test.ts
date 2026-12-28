import { billingOptions, eq, plans, planVersions, subscriptions, users } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, describe, expect, it } from 'vitest';
import { cancelInheritedTouristVips } from '../../../src/services/billing/subscription/cancel-inherited-tourist-vip.service.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, getServiceTestDb } from './helpers.ts';
import { nextPlanVersionRank } from './support/plan-version-rank.js';
import { touristVipInheritanceFromDb } from './support/tourist-vip.js';

afterAll(closeServiceTestPool);
const now = agreementFixtureNow;
const clock = { now: () => now };

async function seedStandaloneTouristVip(userId: string): Promise<string> {
    const db = getServiceTestDb();
    const [plan] = await db
        .insert(plans)
        .values({ vertical: 'tourist', slug: crypto.randomUUID(), name: 'Tourist VIP' })
        .returning({ id: plans.id });
    const [version] = await db
        .insert(planVersions)
        .values({
            planId: plan!.id,
            vertical: 'tourist',
            rank: nextPlanVersionRank(),
            sellable: true,
            current: true,
            trialDays: 0,
            allowsPause: false
        })
        .returning({ id: planVersions.id });
    const [option] = await db
        .insert(billingOptions)
        .values({ planVersionId: version!.id, cycle: 'monthly', amount: 25000, currency: 'ARS' })
        .returning({ id: billingOptions.id });
    const [row] = await db
        .insert(subscriptions)
        .values({
            userId,
            vertical: 'tourist',
            planVersionId: version!.id,
            billingOptionId: option!.id,
            paymentMethod: 'CARD',
            status: 'ACTIVE',
            class: 'PRINCIPAL'
        })
        .returning({ id: subscriptions.id });
    return row!.id;
}

function ports() {
    const provider = new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock });
    return {
        provider,
        clock,
        beforeCancelNotice: { beforeCancel: async () => 'SENT' as const },
        touristVipInheritance: { inherits: async () => true }
    };
}

describe('agreement VIP inheritance (AC-7.10 symmetric case)', () => {
    it('cancels a loose tourist VIP when an agreement line inherits VIP', async () => {
        const agreement = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({
                tx,
                state: 'ACTIVE',
                lines: [{ vertical: 'venue', inheritsTouristVip: true }]
            })
        );
        const vipId = await seedStandaloneTouristVip(agreement.userId);
        const result = await cancelInheritedTouristVips(
            { userId: agreement.userId },
            { ...ports(), touristVipInheritance: touristVipInheritanceFromDb }
        );
        expect(result).toEqual({ cancelled: 1, deferred: 0, skipped: 0 });
        const [after] = await getServiceTestDb()
            .select({ status: subscriptions.status })
            .from(subscriptions)
            .where(eq(subscriptions.id, vipId));
        expect(after?.status).toBe('CANCELLED');
    });

    it('keeps a loose tourist VIP when no title inherits VIP', async () => {
        const [user] = await getServiceTestDb()
            .insert(users)
            .values({
                email: `vip-${crypto.randomUUID()}@example.test`,
                displayName: 'VIP owner',
                emailVerified: true,
                lifecycleState: 'ACTIVE'
            })
            .returning({ id: users.id });
        const vipId = await seedStandaloneTouristVip(user!.id);
        const result = await cancelInheritedTouristVips(
            { userId: user!.id },
            { ...ports(), touristVipInheritance: touristVipInheritanceFromDb }
        );
        expect(result).toEqual({ cancelled: 0, deferred: 0, skipped: 1 });
        const [after] = await getServiceTestDb()
            .select({ status: subscriptions.status })
            .from(subscriptions)
            .where(eq(subscriptions.id, vipId));
        expect(after?.status).toBe('ACTIVE');
    });

    it('never cancels an agreement child', async () => {
        const agreement = await getServiceTestDb().transaction(async (tx) =>
            seedAgreement({ tx, state: 'ACTIVE', lines: [{ vertical: 'tourist' }] })
        );
        const childId = agreement.childIds[0];
        if (!childId) throw new Error('Fixture has no child');
        const result = await cancelInheritedTouristVips({ userId: agreement.userId }, ports());
        expect(result).toEqual({ cancelled: 0, deferred: 0, skipped: 0 });
        const [child] = await getServiceTestDb()
            .select({ status: subscriptions.status })
            .from(subscriptions)
            .where(eq(subscriptions.id, childId));
        expect(child?.status).toBe('ACTIVE');
    });
});
