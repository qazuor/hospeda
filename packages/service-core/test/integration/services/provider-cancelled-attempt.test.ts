import {
    and,
    creationSweepModel,
    emailOutbox,
    eq,
    payments,
    providerLinks,
    subscriptionModel,
    subscriptions
} from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeProviderCancelledAttempts } from '../../../src/services/billing/reconciliation/creations/provider-cancelled-attempts-pass';
import { closeProviderCancelledAttempt } from '../../../src/services/billing/subscription/close-provider-cancelled-attempt.service';
import { readOwnSubscriptions } from '../../../src/services/billing/subscription/read-own-plan-state';
import { startSubscription } from '../../../src/services/billing/subscription/start-subscription.service';
import { startSuccession } from '../../../src/services/billing/subscription/start-succession.service';
import { findOpenRetentionsBySubscription } from '../../../src/services/billing/subscription/succession-retained-payment';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    trackSeededReconciliationRow,
    withSeededPendingCreations
} from './reconciliation-sweep-fixtures';
import {
    ensureBillingDeadlineVersion1,
    seedPredecessor,
    seedSuccessionChoice,
    successionClock,
    successionPorts,
    successionReturnUrl
} from './support/succession-fixtures';

vi.mock('../../../src/services/billing/subscription/succession-retained-payment', { spy: true });

afterAll(closeServiceTestPool);
beforeAll(ensureBillingDeadlineVersion1);
afterEach(() => vi.restoreAllMocks());

const TEMPLATE = 'billing.attempt-not-completed';

async function row(id: string) {
    const [found] = await getServiceTestDb()
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, id));
    if (!found) throw new Error(`Subscription ${id} is missing`);
    return found;
}

async function linkOf(subscriptionId: string) {
    const [link] = await getServiceTestDb()
        .select()
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, subscriptionId));
    if (!link) throw new Error(`Subscription ${subscriptionId} has no provider link`);
    return link;
}

function mailsOf(userId: string) {
    return getServiceTestDb()
        .select({ payload: emailOutbox.payload })
        .from(emailOutbox)
        .where(and(eq(emailOutbox.recipientUserId, userId), eq(emailOutbox.template, TEMPLATE)));
}

/** A plan change whose checkout is open: predecessor ACTIVE, first charge in the future. */
async function seedPendingPlanChange(status: 'ACTIVE' | 'SUSPENDED' = 'ACTIVE') {
    const choice = await seedSuccessionChoice();
    const seeded = await seedPredecessor({
        userId: choice.user.id,
        planVersionId: choice.planVersionId,
        billingOptionId: choice.predecessorBillingOptionId,
        status,
        ...(status === 'SUSPENDED' ? { providerState: 'cancelled' as const } : {}),
        honestAboutM1: true
    });
    const ports = successionPorts(seeded.provider);
    const request = {
        userId: choice.user.id,
        predecessorSubscriptionId: seeded.predecessor.id,
        billingOptionId: choice.targetBillingOptionId,
        returnUrl: successionReturnUrl,
        payerEmail: 'payer@example.test'
    };
    const { subscriptionId: successorId } = await startSuccession(request, ports);
    trackSeededReconciliationRow(successorId);
    return { choice, seeded, ports, request, successorId };
}

/** What Mercado Pago does after it rejects the card validation of a future first charge. */
async function providerCancels(seed: Awaited<ReturnType<typeof seedPendingPlanChange>>) {
    await seed.seeded.fake.cancel({
        authorizationId: (await linkOf(seed.successorId)).providerId
    });
}

function runPass(seed: Awaited<ReturnType<typeof seedPendingPlanChange>>, signal?: AbortSignal) {
    return withSeededPendingCreations(() =>
        closeProviderCancelledAttempts(
            { signal },
            { provider: seed.seeded.provider, clock: successionClock }
        )
    );
}

describe('HOS-4525: an attempt the provider cancelled after rejecting the card', () => {
    it('the pass closes the plan change, keeps the current plan and tells the person once', async () => {
        const seed = await seedPendingPlanChange();
        await providerCancels(seed);

        const summary = await runPass(seed);
        const again = await runPass(seed);

        expect(summary).toMatchObject({ closed: 1, failures: [] });
        expect(again.closed).toBe(0);
        expect((await row(seed.successorId)).status).toBe('CHARGE_DECLINED');
        const predecessor = await row(seed.seeded.predecessor.id);
        expect(predecessor.status).toBe('ACTIVE');
        expect(predecessor.succeededById).toBeNull();
        expect((await linkOf(seed.successorId)).cancelledSeenAt).not.toBeNull();
        const mails = await mailsOf(seed.choice.user.id);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({
            subscriptionId: seed.successorId,
            // The renderer rejects anything but a string or null, so the mail would never go out.
            planName: 'Succession target plan',
            attempt: 'PLAN_CHANGE'
        });
        expect(
            await getServiceTestDb()
                .select()
                .from(payments)
                .where(eq(payments.subscriptionId, seed.successorId))
        ).toHaveLength(0);
    });

    it('tells the declined change on the card of the current plan until a new one starts or 7 days pass', async () => {
        const seed = await seedPendingPlanChange();
        await providerCancels(seed);
        await runPass(seed);
        const { updatedAt } = await row(seed.successorId);
        const readCard = async (now: Date) =>
            (await readOwnSubscriptions({ userId: seed.choice.user.id, now })).find(
                ({ id }) => id === seed.seeded.predecessor.id
            );

        const card = await readCard(updatedAt);
        expect(card?.succession).toBeNull();
        expect(card?.declinedPlanChange?.target.name).toBe('Succession target plan');
        const week = new Date(updatedAt.getTime() + 7 * 86_400_000);
        expect((await readCard(week))?.declinedPlanChange).toBeNull();

        const next = await startSuccession(seed.request, seed.ports);
        expect(next.subscriptionId).not.toBe(seed.successorId);
        const retried = await readCard(updatedAt);
        expect(retried?.declinedPlanChange).toBeNull();
        expect(retried?.succession?.successorId).toBe(next.subscriptionId);
    });

    it('does not say the plan continues when the one being replaced is suspended', async () => {
        const seed = await seedPendingPlanChange('SUSPENDED');
        await providerCancels(seed);

        await runPass(seed);

        expect((await mailsOf(seed.choice.user.id))[0]?.payload).toMatchObject({
            attempt: 'PLAN_CHANGE_SUSPENDED'
        });
    });

    it('leaves an attempt the provider still holds open, or already authorized', async () => {
        const seed = await seedPendingPlanChange();
        const check = () =>
            closeProviderCancelledAttempt(
                { subscriptionId: seed.successorId, userId: seed.choice.user.id },
                { provider: seed.seeded.provider, clock: successionClock }
            );

        expect(await check()).toEqual({ outcome: 'STILL_PENDING' });
        await seed.seeded.fake.approve({
            authorizationId: (await linkOf(seed.successorId)).providerId
        });
        expect(await check()).toEqual({
            outcome: 'NOT_APPLICABLE',
            reason: 'AUTHORIZED_AT_PROVIDER'
        });
        expect((await row(seed.successorId)).status).toBe('PENDING_AUTHORIZATION');
        expect(await mailsOf(seed.choice.user.id)).toHaveLength(0);
    });

    it('leaves an attempt with a payment fact to S16', async () => {
        const seed = await seedPendingPlanChange();
        await providerCancels(seed);
        await getServiceTestDb()
            .insert(payments)
            .values({
                subscriptionId: seed.successorId,
                provider: 'MERCADO_PAGO',
                providerFactId: crypto.randomUUID(),
                status: 'FAILED',
                amount: 250000,
                currency: 'ARS',
                factAt: successionClock.now()
            } as typeof payments.$inferInsert);

        const result = await closeProviderCancelledAttempt(
            { subscriptionId: seed.successorId },
            { provider: seed.seeded.provider, clock: successionClock }
        );

        expect(result).toEqual({ outcome: 'NOT_APPLICABLE', reason: 'HAS_PAYMENT_FACT' });
        expect((await row(seed.successorId)).status).toBe('PENDING_AUTHORIZATION');
    });

    it('loses to a cancellation that lands between its read and its write', async () => {
        const seed = await seedPendingPlanChange();
        await providerCancels(seed);
        const read = seed.seeded.fake.readAuthorization.bind(seed.seeded.fake);
        vi.spyOn(seed.seeded.fake, 'readAuthorization').mockImplementationOnce(async (input) => {
            const result = await read(input);
            await getServiceTestDb().transaction((tx) =>
                subscriptionModel.abandonReplacedPendingAuthorization({
                    subscriptionId: seed.successorId,
                    predecessorId: seed.seeded.predecessor.id,
                    now: successionClock.now(),
                    tx: tx as never
                })
            );
            return result;
        });

        const result = await closeProviderCancelledAttempt(
            { subscriptionId: seed.successorId },
            { provider: seed.seeded.provider, clock: successionClock }
        );

        expect(result).toEqual({ outcome: 'NOT_APPLICABLE', reason: 'LOST_RACE' });
        expect((await row(seed.successorId)).status).toBe('ABANDONED');
        expect(await mailsOf(seed.choice.user.id)).toHaveLength(0);
    });

    it('re-evaluates the payments S19 retained on the predecessor, only once it closes', async () => {
        const seed = await seedPendingPlanChange();
        const retentions = vi.mocked(findOpenRetentionsBySubscription);
        retentions.mockClear();
        const close = () =>
            closeProviderCancelledAttempt(
                { subscriptionId: seed.successorId },
                { provider: seed.seeded.provider, clock: successionClock }
            );
        await close();
        expect(retentions).not.toHaveBeenCalled();
        await providerCancels(seed);
        await close();
        expect(retentions).toHaveBeenCalledWith({ subscriptionId: seed.seeded.predecessor.id });
    });

    it('stops after three outages in a row, but a failure of one row never hides the next', async () => {
        const seeds: Awaited<ReturnType<typeof seedPendingPlanChange>>[] = [];
        for (let index = 0; index < 4; index++) seeds.push(await seedPendingPlanChange());
        const [first] = seeds;
        if (!first) throw new Error('No seed');
        const ids = new Set(seeds.map(({ successorId }) => successorId));
        const original = creationSweepModel.listPendingCreationPage.bind(creationSweepModel);
        vi.spyOn(creationSweepModel, 'listPendingCreationPage').mockImplementation(async (input) =>
            (await original({ ...input, limit: 10_000 })).filter(({ subscription }) =>
                ids.has(subscription.id)
            )
        );
        const read = vi.spyOn(first.seeded.fake, 'readAuthorization');
        const pass = () =>
            closeProviderCancelledAttempts(
                {},
                { provider: first.seeded.provider, clock: successionClock }
            );

        read.mockRejectedValue(
            new PaymentProviderError({
                code: 'UNAVAILABLE',
                capability: 'read',
                message: 'timeout',
                transient: { kind: 'UNAVAILABLE' }
            })
        );
        expect(await pass()).toMatchObject({ rowsRead: 3, stoppedOnProvider: true });

        read.mockRejectedValue(new Error('this row only'));
        expect(await pass()).toMatchObject({ rowsRead: 4, stoppedOnProvider: false });
    });

    it('answers NOT_FOUND to another person', async () => {
        const seed = await seedPendingPlanChange();
        await expect(
            closeProviderCancelledAttempt(
                { subscriptionId: seed.successorId, userId: crypto.randomUUID() },
                { provider: seed.seeded.provider, clock: successionClock }
            )
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('reports a failed read, keeps the row and stops on the job budget', async () => {
        const seed = await seedPendingPlanChange();
        const failing = vi
            .spyOn(seed.seeded.fake, 'readAuthorization')
            .mockRejectedValue(new Error('provider down'));

        const summary = await runPass(seed);
        expect(summary.failures).toContainEqual({
            subscriptionId: seed.successorId,
            message: 'provider down'
        });
        expect((await row(seed.successorId)).status).toBe('PENDING_AUTHORIZATION');

        failing.mockClear();
        const aborted = new AbortController();
        aborted.abort();
        expect(await runPass(seed, aborted.signal)).toMatchObject({
            rowsRead: 0,
            stoppedOnBudget: true
        });
        expect(failing).not.toHaveBeenCalled();
    });

    it('closes a first signup too, and frees its vertical for a new one', async () => {
        const choice = await seedSuccessionChoice();
        const other = await seedPendingPlanChange();
        const ports = successionPorts(other.seeded.provider);
        const request = {
            userId: choice.user.id,
            billingOptionId: choice.predecessorBillingOptionId,
            returnUrl: successionReturnUrl,
            payerEmail: `payer-${crypto.randomUUID()}@example.test`
        };
        const started = await startSubscription(request, ports);
        await other.seeded.fake.cancel({ authorizationId: started.authorizationId });

        const result = await closeProviderCancelledAttempt(
            { subscriptionId: started.subscriptionId },
            { provider: other.seeded.provider, clock: successionClock }
        );

        expect(result).toEqual({ outcome: 'CLOSED' });
        expect((await mailsOf(choice.user.id))[0]?.payload).toMatchObject({
            planName: expect.any(String),
            attempt: 'SIGNUP'
        });
        const next = await startSubscription(request, ports);
        expect(next.subscriptionId).not.toBe(started.subscriptionId);
    });
});
