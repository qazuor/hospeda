/** HOS-3587 (AC-7.6): a vertical a live agreement covers cannot be bought separately. */
import {
    billingDeadlineVersions,
    billingOptions,
    type DrizzleClient,
    emailOutbox,
    eq,
    inArray,
    plans,
    planVersions,
    subscriptions,
    users
} from '@repo/db';
import type { PaymentProvider } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import type { VerticalValue } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { admitSuccessionPredecessor } from '../../../src/services/billing/subscription/admit-succession-predecessor.js';
import { startManualSubscription } from '../../../src/services/billing/subscription/start-manual-subscription.service.js';
import {
    startSubscription,
    startTeamCardSubscription
} from '../../../src/services/billing/subscription/start-subscription.service.js';
import {
    type AgreementFixtureState,
    agreementFixtureNow,
    seedAgreement
} from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { waitForLockWaiters } from './support/agreement-lifecycle-fixtures.js';
import { nextPlanVersionRank } from './support/plan-version-rank.js';
import { noTouristVip } from './support/tourist-vip.js';

const clock = { now: () => agreementFixtureNow };
const LIVE_STATES: readonly AgreementFixtureState[] = [
    'PENDING',
    'ACTIVE',
    'GRACE',
    'SUSPENDED',
    'CANCEL_SCHEDULED'
];
const REFUSAL = { code: 'ALREADY_EXISTS', reason: 'VERTICAL_IN_AGREEMENT' } as const;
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

/** A public plan on sale with one monthly option. */
async function seedOption(input: {
    readonly vertical: VerticalValue;
    readonly paymentMethods: ('CARD' | 'MANUAL')[];
}): Promise<string> {
    const db = getServiceTestDb();
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    await db
        .insert(plans)
        .values({ id: planId, vertical: input.vertical, slug: `s1-${planId}`, name: 'Public' });
    await db.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical: input.vertical,
        rank: nextPlanVersionRank(),
        sellable: true,
        current: true,
        trialDays: 0,
        allowsPause: false,
        paymentMethods: input.paymentMethods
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
function recordingPorts() {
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
    }) as unknown as PaymentProvider;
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
            touristVipInheritance: noTouristVip,
            paidSignupsFreeze: { isFrozen: async () => false }
        }
    };
}
type Ports = ReturnType<typeof recordingPorts>['ports'];

interface Entry {
    readonly name: string;
    readonly vertical: VerticalValue;
    readonly paymentMethods: ('CARD' | 'MANUAL')[];
    readonly start: (input: {
        readonly userId: string;
        readonly billingOptionId: string;
        readonly ports: Ports;
    }) => Promise<unknown>;
}

const returnUrl = 'https://example.test';
/** Every way to buy a vertical outside its agreement; action 6 uses the last three. */
const ENTRIES: readonly Entry[] = [
    {
        name: 'S1 checkout',
        vertical: 'accommodation',
        paymentMethods: ['CARD'],
        start: ({ ports, ...input }) => startSubscription({ ...input, returnUrl }, ports)
    },
    {
        name: 'Partner card setup',
        vertical: 'partner',
        paymentMethods: ['CARD', 'MANUAL'],
        start: ({ ports, ...input }) => startTeamCardSubscription({ ...input, returnUrl }, ports)
    },
    {
        name: 'manual signup',
        vertical: 'partner',
        paymentMethods: ['CARD', 'MANUAL'],
        start: ({ ports, ...input }) => startManualSubscription(input, ports)
    },
    {
        name: 'manual signup inside the caller transaction',
        vertical: 'partner',
        paymentMethods: ['CARD', 'MANUAL'],
        start: ({ ports, ...input }) =>
            getServiceTestDb().transaction((tx) => startManualSubscription({ ...input, tx }, ports))
    }
];

async function written(userId: string) {
    const db = getServiceTestDb();
    return {
        rows: await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.userId, userId))
            .orderBy(subscriptions.id),
        mails: await db.select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, userId))
    };
}

/** Live PRINCIPAL rows of one vertical: the invariant is never more than one. */
async function liveTitles(input: { readonly userId: string; readonly vertical: string }) {
    const { rows } = await written(input.userId);
    return rows.filter(
        (row) =>
            row.class === 'PRINCIPAL' &&
            row.vertical === input.vertical &&
            !['CANCELLED', 'ABANDONED', 'CHARGE_DECLINED'].includes(row.status)
    );
}

const settle = (promise: Promise<unknown>) =>
    promise.then(
        (value) => ({ value, error: undefined }),
        (error: unknown) => ({ value: undefined, error })
    );

/** A transaction that did its work and holds its locks until it is released. */
async function heldTransaction<T>(work: (tx: DrizzleClient) => Promise<T>) {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    let worked: (value: T) => void = () => {};
    let failed: (error: unknown) => void = () => {};
    const done = new Promise<T>((resolve, reject) => {
        worked = resolve;
        failed = reject;
    });
    const committed = getServiceTestDb()
        .transaction(async (tx) => {
            worked(await work(tx));
            await gate;
        })
        .catch((error: unknown) => {
            failed(error);
            throw error;
        });
    committed.catch(() => {});
    const result = await done;
    return {
        result,
        commit: async () => {
            release();
            await committed;
        }
    };
}

describe.each(ENTRIES)('$name on a vertical with an agreement (AC-7.6)', (entry) => {
    it.each(LIVE_STATES)('refuses with a %s child, writing nothing', async (state) => {
        const userId = await seedCustomer();
        await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, userId, state, lines: [{ vertical: entry.vertical }] })
        );
        const billingOptionId = await seedOption(entry);
        const before = await written(userId);
        const { ports, calls } = recordingPorts();

        const { error } = await settle(entry.start({ userId, billingOptionId, ports }));

        expect(error).toMatchObject(REFUSAL);
        expect(await written(userId)).toEqual(before);
        expect(calls).toEqual([]);
    });

    it('refuses before it starts closing a declined attempt', async () => {
        const userId = await seedCustomer();
        const billingOptionId = await seedOption(entry);
        await entry.start({ userId, billingOptionId, ports: recordingPorts().ports });
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CHARGE_DECLINED' })
            .where(eq(subscriptions.userId, userId));
        await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, userId, lines: [{ vertical: entry.vertical }] })
        );
        const { ports, calls } = recordingPorts();

        const { error } = await settle(entry.start({ userId, billingOptionId, ports }));

        // The cleanup would answer PREVIOUS_ATTEMPT_CLOSING and touch the provider.
        expect(error).toMatchObject(REFUSAL);
        expect(calls).toEqual([]);
    });

    it('sells a vertical the agreement does not cover', async () => {
        const userId = await seedCustomer();
        await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, userId, lines: [{ vertical: 'venue' }] })
        );
        const billingOptionId = await seedOption(entry);

        await entry.start({ userId, billingOptionId, ports: recordingPorts().ports });

        const live = await liveTitles({ userId, vertical: entry.vertical });
        expect(live).toHaveLength(1);
        expect(live[0]).toMatchObject({ status: 'PENDING_AUTHORIZATION', billingOptionId });
    });

    it('sells the vertical again once its agreement ended', async () => {
        const userId = await seedCustomer();
        await getServiceTestDb().transaction((tx) =>
            seedAgreement({
                tx,
                userId,
                state: 'CANCELLED',
                lines: [{ vertical: entry.vertical }]
            })
        );
        const billingOptionId = await seedOption(entry);

        await entry.start({ userId, billingOptionId, ports: recordingPorts().ports });

        expect(await liveTitles({ userId, vertical: entry.vertical })).toHaveLength(1);
    });

    it.each([
        'PENDING',
        'ACTIVE'
    ] as const)('loses with the typed reason against a simultaneous %s agreement', async (state) => {
        const userId = await seedCustomer();
        const billingOptionId = await seedOption(entry);
        const agreement = await heldTransaction((tx) =>
            seedAgreement({ tx, userId, state, lines: [{ vertical: entry.vertical }] })
        );
        const { ports, calls } = recordingPorts();

        const purchase = settle(entry.start({ userId, billingOptionId, ports }));
        await waitForLockWaiters();
        await agreement.commit();
        const { error } = await purchase;

        expect(error).toMatchObject(REFUSAL);
        expect(calls).toEqual([]);
        const live = await liveTitles({ userId, vertical: entry.vertical });
        expect(live.map((row) => row.id)).toEqual(agreement.result.childIds);
    });
});

describe('the purchase that gets there first (AC-7.6)', () => {
    it('keeps a simultaneous agreement from covering the same vertical', async () => {
        const userId = await seedCustomer();
        const billingOptionId = await seedOption({
            vertical: 'partner',
            paymentMethods: ['CARD', 'MANUAL']
        });
        const { ports } = recordingPorts();
        const purchase = await heldTransaction((tx) =>
            startManualSubscription({ userId, billingOptionId, tx }, ports)
        );

        const agreement = settle(
            getServiceTestDb().transaction((tx) =>
                seedAgreement({ tx, userId, lines: [{ vertical: 'partner' }] })
            )
        );
        await waitForLockWaiters();
        await purchase.commit();
        const { error } = await agreement;

        expect(error).toMatchObject({
            cause: { code: '23505', constraint: 'uq_subscription_commitment_origin' }
        });
        const live = await liveTitles({ userId, vertical: 'partner' });
        expect(live.map((row) => row.id)).toEqual([purchase.result.subscriptionId]);
    });
});

describe('succession over an agreement child (AC-7.6)', () => {
    it.each(LIVE_STATES)('does not admit a %s child as predecessor', async (state) => {
        const userId = await seedCustomer();
        const { childIds } = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, userId, state })
        );
        const { ports, calls } = recordingPorts();

        const { error } = await settle(
            admitSuccessionPredecessor(
                { predecessorSubscriptionId: childIds[0] as string, userId },
                ports
            )
        );

        expect(error).toMatchObject(REFUSAL);
        expect(calls).toEqual([]);
    });

    it('answers 404 to another account before telling the child apart', async () => {
        const userId = await seedCustomer();
        const { childIds } = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, userId })
        );

        const { error } = await settle(
            admitSuccessionPredecessor(
                {
                    predecessorSubscriptionId: childIds[0] as string,
                    userId: crypto.randomUUID()
                },
                recordingPorts().ports
            )
        );

        expect(error).toMatchObject({ reason: 'PREDECESSOR_NOT_FOUND' });
    });
});
