import {
    billingDeadlineVersions,
    eq,
    providerLinks,
    subscriptionModel,
    subscriptions,
    users
} from '@repo/db';
import type { PaymentProvider } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import type { BillingDeadlineValues } from '@repo/schemas';
import type { MirrorDelegates } from '../../../../src/services/billing/notice/provider-notice-ports';
import { getServiceTestDb, getServiceTestPool } from '../helpers';
import { nextPlanVersionRank } from './plan-version-rank.js';
import { noTouristVip } from './tourist-vip';

export const successionClock = { now: () => new Date('2026-10-11T13:00:00.000Z') };
export const successionReturnUrl = 'https://hospeda.example/account';

const deadlineValues = {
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

export async function ensureBillingDeadlineVersion1(): Promise<void> {
    await getServiceTestDb()
        .insert(billingDeadlineVersions)
        .values({ version: 1, values: deadlineValues })
        .onConflictDoNothing();
}

export async function seedSuccessionChoice(options: { readonly targetSellable?: boolean } = {}) {
    await ensureBillingDeadlineVersion1();
    const [user] = await getServiceTestDb()
        .insert(users)
        .values({
            email: `succession-${crypto.randomUUID()}@example.test`,
            displayName: 'Succession test user',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning();
    if (!user) throw new Error('Could not seed succession user');
    const predecessorPlanId = (
        await getServiceTestPool().query<{ id: string }>(
            'INSERT INTO plan (vertical, slug, name, family) VALUES ($1, $2, $3, $4) RETURNING id',
            ['accommodation', `succession-${crypto.randomUUID()}`, 'Succession plan', 'SINGLE']
        )
    ).rows[0]?.id;
    if (!predecessorPlanId) throw new Error('Could not seed succession plan');
    const targetPlanId = (
        await getServiceTestPool().query<{ id: string }>(
            'INSERT INTO plan (vertical, slug, name, family) VALUES ($1, $2, $3, $4) RETURNING id',
            [
                'accommodation',
                `succession-target-${crypto.randomUUID()}`,
                'Succession target plan',
                'SINGLE'
            ]
        )
    ).rows[0]?.id;
    if (!targetPlanId) throw new Error('Could not seed succession target plan');
    const planVersionId = (
        await getServiceTestPool().query<{ id: string }>(
            'INSERT INTO plan_version (plan_id, vertical, rank, sellable, current, trial_days, allows_pause) VALUES ($1, $2, $3, true, true, 0, false) RETURNING id',
            [predecessorPlanId, 'accommodation', nextPlanVersionRank()]
        )
    ).rows[0]?.id;
    if (!planVersionId) throw new Error('Could not seed succession plan version');
    const targetPlanVersionId = (
        await getServiceTestPool().query<{ id: string }>(
            'INSERT INTO plan_version (plan_id, vertical, rank, sellable, current, trial_days, allows_pause) VALUES ($1, $2, $3, $4, true, 0, false) RETURNING id',
            [targetPlanId, 'accommodation', nextPlanVersionRank(), options.targetSellable ?? true]
        )
    ).rows[0]?.id;
    if (!targetPlanVersionId) throw new Error('Could not seed succession target plan version');
    const predecessorOptionId = (
        await getServiceTestPool().query<{ id: string }>(
            "INSERT INTO billing_option (plan_version_id, cycle, amount, currency) VALUES ($1, 'monthly', 250000, 'ARS') RETURNING id",
            [planVersionId]
        )
    ).rows[0]?.id;
    const targetOptionId = (
        await getServiceTestPool().query<{ id: string }>(
            "INSERT INTO billing_option (plan_version_id, cycle, amount, currency) VALUES ($1, 'quarterly', 250000, 'ARS') RETURNING id",
            [targetPlanVersionId]
        )
    ).rows[0]?.id;
    if (!predecessorOptionId || !targetOptionId)
        throw new Error('Could not seed succession billing options');
    return {
        user,
        planId: predecessorPlanId,
        planVersionId,
        targetPlanVersionId,
        predecessorBillingOptionId: predecessorOptionId,
        targetBillingOptionId: targetOptionId
    };
}

export function successionPorts(provider: PaymentProvider, mirror?: MirrorDelegates) {
    return {
        provider,
        clock: successionClock,
        planPolicy: async ({ planVersionId }: { readonly planVersionId: string }) => {
            const result = await getServiceTestPool().query<{
                current: boolean;
                sellable: boolean;
                allows_pause: boolean;
            }>('SELECT current, sellable, allows_pause FROM plan_version WHERE id = $1', [
                planVersionId
            ]);
            const version = result.rows[0];
            return {
                graceDays: 10,
                allowsPause: version?.allows_pause ?? false,
                current: version?.current ?? false,
                sellable: version?.sellable ?? false
            };
        },
        beforeCancelNotice: { beforeCancel: async () => 'SENT' as const },
        touristVipInheritance: noTouristVip,
        mirror
    };
}

export async function seedPredecessor(input: {
    readonly userId: string;
    readonly planVersionId: string;
    readonly billingOptionId: string;
    readonly status: string;
    readonly paymentMethod?: 'CARD' | 'MANUAL';
    readonly providerState?: 'active' | 'paused' | 'cancelled';
    readonly honestAboutM1?: boolean;
    readonly activateThroughService?: boolean;
}) {
    let fake: FakePaymentProvider;
    if (input.honestAboutM1) {
        fake = new FakePaymentProvider({
            clock: successionClock,
            idNamespace: crypto.randomUUID(),
            honestAbout: [{ lie: 'M1', why: 'create a healthy predecessor for succession' }]
        });
    } else {
        fake = new FakePaymentProvider({
            clock: successionClock,
            idNamespace: crypto.randomUUID()
        });
    }
    const provider: PaymentProvider = fake;
    const { startSubscription } = await import(
        '../../../../src/services/billing/subscription/start-subscription.service'
    );
    const started = await startSubscription(
        {
            userId: input.userId,
            billingOptionId: input.billingOptionId,
            returnUrl: successionReturnUrl,
            // HOS-2218: a succession reuses the predecessor's declared payer email.
            payerEmail: `payer-${crypto.randomUUID()}@example.test`
        },
        successionPorts(provider)
    );
    await fake.approve({ authorizationId: started.authorizationId });
    if (input.providerState === 'paused')
        await fake.pause({ authorizationId: started.authorizationId });
    if (input.providerState === 'cancelled')
        await fake.cancel({ authorizationId: started.authorizationId });
    if (input.activateThroughService) {
        const { activateSubscription } = await import(
            '../../../../src/services/billing/subscription/activate-subscription.service'
        );
        const activated = await activateSubscription(
            started.subscriptionId,
            successionPorts(provider)
        );
        if (!activated.activated) throw new Error('Could not activate seeded predecessor');
    } else {
        const activated = await subscriptionModel.activatePendingAuthorization({
            subscriptionId: started.subscriptionId,
            now: successionClock.now()
        });
        if (!activated) throw new Error('Could not activate seeded predecessor');
    }
    await getServiceTestDb()
        .update(subscriptions)
        .set({ status: input.status, paymentMethod: input.paymentMethod ?? 'CARD' })
        .where(eq(subscriptions.id, started.subscriptionId));
    const [predecessor] = await getServiceTestDb()
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, started.subscriptionId));
    const [providerLink] = await getServiceTestDb()
        .select()
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, started.subscriptionId));
    if (!predecessor || !providerLink)
        throw new Error('Seeded predecessor is missing its provider link');
    return { fake, provider, started, predecessor };
}
