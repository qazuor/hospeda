/** Real purchases next to an agreement: a customer, a plan on sale and ports that record calls. */
import {
    billingDeadlineVersions,
    billingOptions,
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
import { agreementFixtureNow } from '../agreement-fixtures.js';
import { getServiceTestDb } from '../helpers.js';
import { nextPlanVersionRank } from './plan-version-rank.js';
import { noTouristVip } from './tourist-vip.js';

const clock = { now: () => agreementFixtureNow };
const seededUsers: string[] = [];
const seededVersions: string[] = [];

/** The billing deadlines a purchase reads. */
export async function seedPurchaseDeadlines(): Promise<void> {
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
}

/** Closes what the case left live, so no later case sees it. */
export async function retirePurchases(): Promise<void> {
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
}

/** A committed customer account, retired by {@link retirePurchases}. */
export async function seedCustomer(): Promise<string> {
    const id = crypto.randomUUID();
    await getServiceTestDb()
        .insert(users)
        .values({ id, slug: id, email: `${id}@example.test`, emailVerified: true });
    seededUsers.push(id);
    return id;
}

/** A public plan on sale with one monthly option and an optional VIP inheritance flag. */
export async function seedOption(input: {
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
export function recordingPorts(inheritance = noTouristVip) {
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
/** The ports a purchase takes. */
export type Ports = ReturnType<typeof recordingPorts>['ports'];

/** The checkout return URL of every purchase. */
export const returnUrl = 'https://example.test';

/** Every subscription row of the customer. */
export async function written(userId: string) {
    const db = getServiceTestDb();
    return db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.userId, userId))
        .orderBy(subscriptions.id);
}

/** Waits for a promise and keeps its error as a value. */
export const settle = (promise: Promise<unknown>) =>
    promise.then(
        (value) => ({ value, error: undefined }),
        (error: unknown) => ({ value: undefined, error })
    );

/** The live rows of the customer, as `class:vertical:status`. */
export const liveRows = async (userId: string) =>
    (await written(userId))
        .filter((row) => !['CANCELLED', 'ABANDONED', 'CHARGE_DECLINED'].includes(row.status))
        .map((row) => `${row.class}:${row.vertical}:${row.status}`)
        .sort();
