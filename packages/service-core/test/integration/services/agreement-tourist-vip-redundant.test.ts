/** HOS-3590 (D26, AC-7.10): a VIP-inheriting plan is refused next to a live agreement tourist child. */
import {
    billingDeadlineVersions,
    billingOptions,
    eq,
    inArray,
    plans,
    planVersions,
    subscriptionModel,
    subscriptions,
    users
} from '@repo/db';
import type { PaymentProvider } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import type { VerticalValue } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer.js';
import { lockCustomerRow } from '../../../src/services/billing/agreement/lock-customer-row.js';
import { startManualSubscription } from '../../../src/services/billing/subscription/start-manual-subscription.service.js';
import {
    startSubscription,
    startTeamCardSubscription
} from '../../../src/services/billing/subscription/start-subscription.service.js';
import { startSuccession } from '../../../src/services/billing/subscription/start-succession.service.js';
import {
    type AgreementFixtureState,
    agreementFixtureNow,
    seedAgreement
} from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { waitForBlockedBackends } from './support/lock-waiters.js';
import { nextPlanVersionRank } from './support/plan-version-rank.js';
import { noTouristVip, touristVipInheritanceFromDb } from './support/tourist-vip.js';

const clock = { now: () => agreementFixtureNow };
const LIVE_STATES: readonly AgreementFixtureState[] = [
    'PENDING',
    'ACTIVE',
    'GRACE',
    'SUSPENDED',
    'CANCEL_SCHEDULED'
];
const REFUSAL = { code: 'VALIDATION_ERROR', reason: 'AGREEMENT_TOURIST_VIP_REDUNDANT' } as const;
const seededUsers: string[] = [];
const seededVersions: string[] = [];

beforeAll(async () => {
    await getServiceTestDb()
        .insert(billingDeadlineVersions)
        .values({
            version: 1,
            values: {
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
            }
        })
        .onConflictDoNothing();
});
afterEach(async () => {
    const db = getServiceTestDb();
    const versions = seededVersions.splice(0);
    if (versions.length > 0)
        await db
            .update(planVersions)
            .set({ current: false })
            .where(inArray(planVersions.id, versions));
    const ids = seededUsers.splice(0);
    if (ids.length === 0) return;
    await db
        .update(subscriptions)
        .set({
            status: 'CANCELLED',
            graceStartedAt: null,
            graceEndsAt: null,
            serviceEndsAt: null
        })
        .where(inArray(subscriptions.userId, ids));
});
afterAll(closeServiceTestPool);

async function seedCustomer(): Promise<string> {
    const id = crypto.randomUUID();
    await getServiceTestDb()
        .insert(users)
        .values({ id, slug: id, email: `${id}@example.test`, emailVerified: true });
    seededUsers.push(id);
    return id;
}

/** A public plan on sale with one monthly option and an optional VIP inheritance flag. */
async function seedOption(input: {
    readonly vertical: VerticalValue;
    readonly paymentMethods: ('CARD' | 'MANUAL')[];
    readonly inheritsTouristVip?: boolean;
}): Promise<string> {
    const db = getServiceTestDb();
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    await db
        .insert(plans)
        .values({ id: planId, vertical: input.vertical, slug: `vip-${planId}`, name: 'Public' });
    await db.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical: input.vertical,
        rank: nextPlanVersionRank(),
        sellable: true,
        current: true,
        trialDays: 0,
        allowsPause: false,
        paymentMethods: input.paymentMethods,
        inheritsTouristVip: input.inheritsTouristVip ?? false
    });
    seededVersions.push(planVersionId);
    const [option] = await db
        .insert(billingOptions)
        .values({ planVersionId, cycle: 'monthly', amount: 3000, currency: 'ARS' })
        .returning({ id: billingOptions.id });
    if (!option) throw new Error('Expected option');
    return option.id;
}

/** Ports whose provider records the name of every capability the service touches. */
function recordingPorts(inheritance = noTouristVip) {
    const calls: string[] = [];
    const fake = new FakePaymentProvider({
        clock,
        idNamespace: crypto.randomUUID(),
        honestAbout: [{ lie: 'M1', why: 'the allowed purchase needs its creation to land' }]
    });
    const provider = new Proxy(fake, {
        get(target, key) {
            const value: unknown = Reflect.get(target, key, target);
            if (typeof value !== 'function') return value;
            return (...args: unknown[]) => {
                calls.push(String(key));
                return Reflect.apply(value, target, args);
            };
        }
    }) as unknown as PaymentProvider & Pick<FakePaymentProvider, 'approve'>;
    return {
        calls,
        ports: {
            provider,
            clock,
            planPolicy: async () => ({
                graceDays: 10,
                allowsPause: false,
                current: true,
                sellable: true
            }),
            beforeCancelNotice: { beforeCancel: async () => 'SENT' as const },
            touristVipInheritance: inheritance,
            paidSignupsFreeze: { isFrozen: async () => false }
        }
    };
}
type Ports = ReturnType<typeof recordingPorts>['ports'];

const returnUrl = 'https://example.test';

async function written(userId: string) {
    const db = getServiceTestDb();
    return db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.userId, userId))
        .orderBy(subscriptions.id);
}

const settle = (promise: Promise<unknown>) =>
    promise.then(
        (value) => ({ value, error: undefined }),
        (error: unknown) => ({ value: undefined, error })
    );

async function seedAgreementTouristChild(userId: string, state: AgreementFixtureState) {
    return getServiceTestDb().transaction((tx) =>
        seedAgreement({ tx, userId, state, lines: [{ vertical: 'tourist' }] })
    );
}

describe.each([
    {
        name: 'S1 checkout',
        vertical: 'accommodation' as const,
        paymentMethods: ['CARD'] as const,
        start: (input: { userId: string; billingOptionId: string; ports: Ports }) =>
            startSubscription({ ...input, returnUrl }, input.ports)
    },
    {
        name: 'Partner card setup',
        vertical: 'partner' as const,
        paymentMethods: ['CARD', 'MANUAL'] as const,
        start: (input: { userId: string; billingOptionId: string; ports: Ports }) =>
            startTeamCardSubscription({ ...input, returnUrl }, input.ports)
    },
    {
        name: 'manual signup',
        vertical: 'partner' as const,
        paymentMethods: ['CARD', 'MANUAL'] as const,
        start: (input: { userId: string; billingOptionId: string; ports: Ports }) =>
            startManualSubscription(input, input.ports)
    }
])('$name of a VIP-inheriting plan (D26)', (entry) => {
    it.each(LIVE_STATES)('refuses with a %s tourist child, writing nothing', async (state) => {
        const userId = await seedCustomer();
        await seedAgreementTouristChild(userId, state);
        const billingOptionId = await seedOption({
            vertical: entry.vertical,
            paymentMethods: [...entry.paymentMethods],
            inheritsTouristVip: true
        });
        const before = await written(userId);
        const { ports, calls } = recordingPorts();

        const { error } = await settle(entry.start({ userId, billingOptionId, ports }));

        expect(error).toMatchObject(REFUSAL);
        expect(await written(userId)).toEqual(before);
        expect(calls).toEqual([]);
    });

    it('sells a plan version without the flag', async () => {
        const userId = await seedCustomer();
        await seedAgreementTouristChild(userId, 'ACTIVE');
        const billingOptionId = await seedOption({
            vertical: entry.vertical,
            paymentMethods: [...entry.paymentMethods],
            inheritsTouristVip: false
        });

        await entry.start({ userId, billingOptionId, ports: recordingPorts().ports });

        const rows = await written(userId);
        const live = rows.filter(
            (row) =>
                row.class === 'PRINCIPAL' &&
                row.vertical === entry.vertical &&
                !['CANCELLED', 'ABANDONED', 'CHARGE_DECLINED'].includes(row.status)
        );
        expect(live).toHaveLength(1);
    });
});

describe('the plan change to a VIP-inheriting version (D26)', () => {
    it('refuses before the predecessor is read, writing nothing', async () => {
        const userId = await seedCustomer();
        await seedAgreementTouristChild(userId, 'ACTIVE');
        const billingOptionId = await seedOption({
            vertical: 'accommodation',
            paymentMethods: ['CARD'],
            inheritsTouristVip: true
        });
        const before = await written(userId);
        const { ports, calls } = recordingPorts();

        const { error } = await settle(
            startSuccession(
                {
                    userId,
                    predecessorSubscriptionId: crypto.randomUUID(),
                    billingOptionId,
                    returnUrl,
                    payerEmail: 'payer@example.test'
                },
                ports as Parameters<typeof startSuccession>[1]
            )
        );

        expect(error).toMatchObject(REFUSAL);
        expect(await written(userId)).toEqual(before);
        expect(calls).toEqual([]);
    });
});

describe('the symmetric case (D26)', () => {
    it('a VIP-inheriting child then a tourist purchase answers TOURIST_VIP_INHERITED', async () => {
        const userId = await seedCustomer();
        await getServiceTestDb().transaction((tx) =>
            seedAgreement({
                tx,
                userId,
                lines: [{ vertical: 'accommodation', inheritsTouristVip: true }]
            })
        );
        const billingOptionId = await seedOption({
            vertical: 'tourist',
            paymentMethods: ['CARD']
        });
        const { ports, calls } = recordingPorts(touristVipInheritanceFromDb);

        const { error } = await settle(
            startSubscription({ userId, billingOptionId, returnUrl }, ports)
        );

        expect(error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'TOURIST_VIP_INHERITED'
        });
        expect(calls).toEqual([]);
    });
});

/**
 * M5: the purchase and the birth of an agreement, in two real transactions. The other session
 * holds the customer's row, signs a tourist agreement and activates it; the purchase, which
 * already passed its unlocked check, must wait for it and then refuse.
 */
async function whileAnAgreementIsSigned(userId: string, purchase: () => Promise<unknown>) {
    let settled: ReturnType<typeof settle> | undefined;
    await getServiceTestDb().transaction(async (tx) => {
        await lockCustomerRow({ tx, userId });
        settled = settle(purchase());
        await waitForBlockedBackends(1);
        const agreement = await seedAgreement({
            tx,
            userId,
            state: 'PENDING',
            lines: [{ vertical: 'tourist' }]
        });
        const { ports } = recordingPorts();
        const activation = await activateAgreementPayer(
            { subscriptionId: agreement.payerId, now: agreementFixtureNow, tx },
            ports
        );
        expect(activation.activated).toBe(true);
    });
    if (!settled) throw new Error('The purchase never started');
    return settled;
}

const liveRows = async (userId: string) =>
    (await written(userId))
        .filter((row) => !['CANCELLED', 'ABANDONED', 'CHARGE_DECLINED'].includes(row.status))
        .map((row) => `${row.class}:${row.vertical}:${row.status}`)
        .sort();

describe('a purchase racing the signature of a tourist agreement (M5)', () => {
    it.each([
        {
            name: 'card checkout',
            vertical: 'accommodation' as const,
            paymentMethods: ['CARD'] as ('CARD' | 'MANUAL')[],
            start: (input: { userId: string; billingOptionId: string }, ports: Ports) =>
                startSubscription({ ...input, returnUrl }, ports)
        },
        {
            name: 'manual signup',
            vertical: 'partner' as const,
            paymentMethods: ['CARD', 'MANUAL'] as ('CARD' | 'MANUAL')[],
            start: (input: { userId: string; billingOptionId: string }, ports: Ports) =>
                startManualSubscription(input, ports)
        }
    ])('$name: the purchase refuses and nothing is charged', async (entry) => {
        const userId = await seedCustomer();
        const billingOptionId = await seedOption({
            vertical: entry.vertical,
            paymentMethods: entry.paymentMethods,
            inheritsTouristVip: true
        });
        const { ports, calls } = recordingPorts();

        const { error } = await whileAnAgreementIsSigned(userId, () =>
            entry.start({ userId, billingOptionId }, ports)
        );

        expect(error).toMatchObject(REFUSAL);
        expect(await liveRows(userId)).toEqual(['ACUERDO:null:ACTIVE', 'PRINCIPAL:tourist:ACTIVE']);
        expect(calls).toEqual([]);
    });

    it('plan change: the predecessor stays and no successor is authorized', async () => {
        const userId = await seedCustomer();
        const { ports, calls } = recordingPorts();
        const plain = await seedOption({ vertical: 'accommodation', paymentMethods: ['CARD'] });
        const bought = await startSubscription(
            { userId, billingOptionId: plain, returnUrl, payerEmail: 'payer@example.test' },
            ports
        );
        await ports.provider.approve({ authorizationId: bought.authorizationId });
        await subscriptionModel.activatePendingAuthorization({
            subscriptionId: bought.subscriptionId,
            now: agreementFixtureNow
        });
        const vip = await seedOption({
            vertical: 'accommodation',
            paymentMethods: ['CARD'],
            inheritsTouristVip: true
        });
        calls.length = 0;

        const { error } = await whileAnAgreementIsSigned(userId, () =>
            startSuccession(
                {
                    userId,
                    predecessorSubscriptionId: bought.subscriptionId,
                    billingOptionId: vip,
                    returnUrl,
                    payerEmail: 'payer@example.test'
                },
                ports as Parameters<typeof startSuccession>[1]
            )
        );

        expect(error).toMatchObject(REFUSAL);
        expect(await liveRows(userId)).toEqual([
            'ACUERDO:null:ACTIVE',
            'PRINCIPAL:accommodation:ACTIVE',
            'PRINCIPAL:tourist:ACTIVE'
        ]);
        expect(calls).not.toContain('authorize');
    });

    it('a plan without the inheritance does not wait for the customer row', async () => {
        const userId = await seedCustomer();
        const billingOptionId = await seedOption({
            vertical: 'accommodation',
            paymentMethods: ['CARD']
        });

        const bought = await getServiceTestDb().transaction(async (tx) => {
            await lockCustomerRow({ tx, userId });
            return startSubscription(
                { userId, billingOptionId, returnUrl },
                recordingPorts().ports
            );
        });

        expect(bought.checkoutUrl).toEqual(expect.any(String));
    });
});
