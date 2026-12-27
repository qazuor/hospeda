/**
 * A plan change to a version that inherits Tourist VIP and the credit of a charge on its
 * predecessor, both complete and at the same time. Both lock the customer's `users` row before the
 * subscription, so neither is chosen as a deadlock victim, and the charge is credited once.
 */
import { coveredPeriods, eq, payments, receipts, subscriptions, users } from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { creditPayment } from '../../../src/services/billing/payment/credit-payment.service.js';
import {
    scheduleSuccessorFirstCharge,
    startSuccession
} from '../../../src/services/billing/subscription/start-succession.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { retirePurchases, seedOption, settle } from './support/agreement-purchase-fixtures.js';
import { waitForBlockedBackends } from './support/lock-waiters.js';
import { retirePlanChanges, seedPlanChange } from './support/plan-change-fixtures.js';
import { successionClock } from './support/succession-fixtures.js';

const paymentIds: string[] = [];
const TAUGHT_EMAIL = 'taught-by-the-charge@example.test';

afterEach(async () => {
    for (const id of paymentIds.splice(0))
        await getServiceTestDb().delete(receipts).where(eq(receipts.paymentId, id));
    await retirePlanChanges();
    await retirePurchases();
});
afterAll(closeServiceTestPool);

/** A live predecessor with one pending charge that will teach a new payer email. */
async function seedRace() {
    const db = getServiceTestDb();
    const seeded = await seedPlanChange({});
    const vipOptionId = await seedOption({
        vertical: 'accommodation',
        paymentMethods: ['CARD'],
        inheritsTouristVip: true
    });
    await db
        .update(subscriptions)
        .set({ declaredPayerEmail: TAUGHT_EMAIL })
        .where(eq(subscriptions.id, seeded.predecessor.id));
    const [payment] = await db
        .insert(payments)
        .values({
            subscriptionId: seeded.predecessor.id,
            amount: 250000,
            currency: 'ARS',
            status: 'PENDING',
            provider: 'fake',
            providerFactId: crypto.randomUUID(),
            factAt: successionClock.now()
        })
        .returning({ id: payments.id });
    if (!payment) throw new Error('Payment fixture missing');
    paymentIds.push(payment.id);
    return { seeded, vipOptionId, paymentId: payment.id };
}

type Race = Awaited<ReturnType<typeof seedRace>>;

/** Runs the real plan change; `beforeInsert` runs right before the transaction that inserts. */
const changePlan = ({ seeded, vipOptionId }: Race, beforeInsert: () => Promise<void>) =>
    startSuccession(
        {
            userId: seeded.user.id,
            predecessorSubscriptionId: seeded.predecessor.id,
            billingOptionId: vipOptionId,
            returnUrl: seeded.input.returnUrl
        },
        {
            ...seeded.ports,
            planPolicy: async () => ({
                graceDays: 10,
                allowsPause: false,
                current: true,
                sellable: true
            }),
            firstChargeSchedule: async (input) => {
                await beforeInsert();
                return scheduleSuccessorFirstCharge(input);
            }
        }
    );

const credit = (
    race: Race,
    ports: { readonly beforeOptimisticUpdate?: () => Promise<void> } = {}
) =>
    creditPayment(
        { paymentId: race.paymentId, chargeCreatedAt: successionClock.now() },
        { clock: successionClock, ...ports }
    );

/** The charge was credited exactly once, taught its email, and the plan change went through. */
async function expectBothLanded(race: Race) {
    const db = getServiceTestDb();
    const [payment] = await db.select().from(payments).where(eq(payments.id, race.paymentId));
    expect(payment?.status).toBe('SUCCEEDED');
    expect(
        await db.select().from(coveredPeriods).where(eq(coveredPeriods.paymentId, race.paymentId))
    ).toHaveLength(1);
    expect(
        await db.select().from(receipts).where(eq(receipts.paymentId, race.paymentId))
    ).toHaveLength(1);
    const [user] = await db.select().from(users).where(eq(users.id, race.seeded.user.id));
    expect(user?.lastSuccessfulPayerEmail).toBe(TAUGHT_EMAIL);
    const successors = await db
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.succeedsId, race.seeded.predecessor.id));
    expect(successors).toEqual([{ status: 'PENDING_AUTHORIZATION' }]);
}

describe('a plan change that inherits Tourist VIP against the credit of a charge', () => {
    it('the credit holds its locks first: the plan change waits and both land', async () => {
        const race = await seedRace();
        let crediting: ReturnType<typeof settle> | undefined;

        const change = await settle(
            changePlan(
                race,
                () =>
                    new Promise<void>((resolve) => {
                        crediting = settle(
                            credit(race, {
                                // The credit holds the subscription here and has not yet written
                                // `users`: let the plan change in and wait until it is blocked.
                                beforeOptimisticUpdate: async () => {
                                    resolve();
                                    await waitForBlockedBackends(1);
                                }
                            })
                        );
                    })
            )
        );
        const credited = await crediting;

        expect(change.error).toBeUndefined();
        expect(credited).toEqual({
            value: { outcome: 'CREDITED', coverage: 'WRITTEN' },
            error: undefined
        });
        await expectBothLanded(race);
        await expect(credit(race)).resolves.toMatchObject({ outcome: 'ALREADY_CREDITED' });
        await expectBothLanded(race);
    });

    it('the plan change holds the customer first: the credit waits and both land', async () => {
        const race = await seedRace();
        const db = getServiceTestDb();
        let holding: Promise<void> | undefined;
        let crediting: ReturnType<typeof settle> | undefined;

        const change = await settle(
            changePlan(
                race,
                () =>
                    new Promise<void>((resolve, reject) => {
                        // A third session holds the predecessor, so the plan change stops with
                        // the customer locked; the credit starts only then.
                        holding = db.transaction(async (tx) => {
                            await tx
                                .select({ id: subscriptions.id })
                                .from(subscriptions)
                                .where(eq(subscriptions.id, race.seeded.predecessor.id))
                                .for('update');
                            resolve();
                            await waitForBlockedBackends(1);
                            crediting = settle(credit(race));
                            await waitForBlockedBackends(2);
                        });
                        holding.catch(reject);
                    })
            )
        );
        await holding;
        const credited = await crediting;

        expect(change.error).toBeUndefined();
        expect(credited?.value).toEqual({ outcome: 'CREDITED', coverage: 'WRITTEN' });
        await expectBothLanded(race);
    });

    it('the credit queues first for the subscription: the plan change waits for it and both land', async () => {
        const race = await seedRace();
        const db = getServiceTestDb();
        let holding: Promise<void> | undefined;
        let crediting: ReturnType<typeof settle> | undefined;

        const change = await settle(
            changePlan(
                race,
                () =>
                    new Promise<void>((resolve, reject) => {
                        // A third session holds the predecessor, so the credit stops waiting for it.
                        // Only then does the plan change go in: it must find the customer taken.
                        holding = db.transaction(async (tx) => {
                            await tx
                                .select({ id: subscriptions.id })
                                .from(subscriptions)
                                .where(eq(subscriptions.id, race.seeded.predecessor.id))
                                .for('update');
                            crediting = settle(credit(race));
                            await waitForBlockedBackends(1);
                            resolve();
                            await waitForBlockedBackends(2);
                        });
                        holding.catch(reject);
                    })
            )
        );
        await holding;
        const credited = await crediting;

        expect(change.error).toBeUndefined();
        expect(credited).toEqual({
            value: { outcome: 'CREDITED', coverage: 'WRITTEN' },
            error: undefined
        });
        await expectBothLanded(race);
    });
});
