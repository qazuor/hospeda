/**
 * HOS-3393 (A4b.5): the declined card attempts a MANUAL offer waits for, and its races with real
 * connections.
 */
import {
    billingDeadlineVersions,
    eq,
    manualPayments,
    providerLinks,
    sql,
    subscriptions
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import {
    type AgreementCreateRequest,
    type BillingDeadlineValues,
    VerticalEnum as V
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { agreementFixtureNow } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { offerRequest } from './support/agreement-offer-fixtures.js';
import { cleanOffers, lineOf, offer, people, written } from './support/agreement-offer-harness.js';
import { seedCoveragePlanVersion, seedCoverageSubscription } from './support/coverage-fixtures.js';
import { waitForBlockedBackends } from './support/lock-waiters.js';

const deadlines = {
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

beforeAll(async () => {
    await getServiceTestDb()
        .insert(billingDeadlineVersions)
        .values({ version: 1, values: deadlines })
        .onConflictDoNothing();
});
afterEach(cleanOffers);
afterAll(closeServiceTestPool);

const manual = (input: Parameters<typeof offerRequest>[0]): AgreementCreateRequest =>
    offerRequest({ paymentMethod: 'MANUAL', graceDays: null, ...input });

const rowsOf = (userId: string) =>
    getServiceTestDb().select().from(subscriptions).where(eq(subscriptions.userId, userId));
const installmentsOf = async (userId: string) =>
    getServiceTestDb()
        .select({ status: manualPayments.status, subscriptionId: manualPayments.subscriptionId })
        .from(manualPayments)
        .innerJoin(subscriptions, eq(subscriptions.id, manualPayments.subscriptionId))
        .where(eq(subscriptions.userId, userId));

describe('a declined card attempt of the customer', () => {
    /** A declined venue signup with its authorization, cancelled at the provider or not. */
    async function declined(userId: string, provider: FakePaymentProvider, cancelled: boolean) {
        const db = getServiceTestDb();
        const plan = await seedCoveragePlanVersion(db, V.VENUE);
        const { subscriptionId: id } = await seedCoverageSubscription(db, {
            userId,
            vertical: V.VENUE,
            planVersionId: plan.planVersionId,
            billingOptionId: plan.billingOptionId,
            status: 'CHARGE_DECLINED'
        });
        const { authorizationId } = await provider.authorize({
            reference: id,
            reason: 'Venue',
            amount: { amountMinor: 1500, currency: 'ARS' },
            cadence: { everyMonths: 1 },
            returnUrl: 'https://example.test/return'
        });
        if (cancelled) await provider.cancel({ authorizationId });
        await db
            .insert(providerLinks)
            .values({ subscriptionId: id, provider: 'MERCADO_PAGO', providerId: authorizationId });
    }
    const fake = () =>
        new FakePaymentProvider({
            clock: { now: () => agreementFixtureNow },
            idNamespace: crypto.randomUUID(),
            honestAbout: [
                { lie: 'M1', why: 'the fixture needs the authorization creation to land' }
            ]
        });
    const CLOSING = { code: 'ALREADY_EXISTS', reason: 'PREVIOUS_ATTEMPT_CLOSING' };

    it('lets the offer through once cancelled, asking the provider with no lock held', async () => {
        const { userId, actor } = await people();
        const provider = fake();
        await declined(userId, provider, true);
        const read = provider.readAuthorization.bind(provider);
        const spy = vi.spyOn(provider, 'readAuthorization').mockImplementation(async (input) => {
            // Fails if the offer already holds the customer's row.
            await getServiceTestDb().transaction((tx) =>
                tx.execute(sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE NOWAIT`)
            );
            return read(input);
        });

        await expect(
            offer(actor, manual({ userId, lines: [await lineOf(V.VENUE)] }), undefined, {
                provider
            })
        ).resolves.toHaveProperty('agreementId');
        expect(spy).toHaveBeenCalledOnce();
    });

    it('is neither asked about nor cancelled by a CARD offer', async () => {
        const { userId, actor } = await people();
        const provider = fake();
        await declined(userId, provider, false);
        const calls = (['readAuthorization', 'cancel'] as const).map((method) =>
            vi.spyOn(provider, method)
        );

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }), undefined, {
                provider
            })
        ).resolves.toHaveProperty('agreementId');
        for (const call of calls) expect(call).not.toHaveBeenCalled();
    });

    it('waits while it is not cancelled, writing nothing', async () => {
        const { userId, actor } = await people();
        const provider = fake();
        await declined(userId, provider, false);
        vi.spyOn(provider, 'cancel').mockRejectedValue(new Error('provider down'));

        await expect(
            offer(actor, manual({ userId, lines: [await lineOf(V.VENUE)] }), undefined, {
                provider
            })
        ).rejects.toMatchObject(CLOSING);
        expect((await written(userId)).agreements).toEqual([]);
    });

    it('waits for one that appeared after the provider was asked', async () => {
        const { userId, actor } = await people();
        const provider = fake();
        await declined(userId, provider, true);
        const read = provider.readAuthorization.bind(provider);
        vi.spyOn(provider, 'readAuthorization').mockImplementationOnce(async (input) => {
            const answer = await read(input);
            await declined(userId, provider, false);
            return answer;
        });

        await expect(
            offer(actor, manual({ userId, lines: [await lineOf(V.VENUE)] }), undefined, {
                provider
            })
        ).rejects.toMatchObject(CLOSING);
        expect((await written(userId)).agreements).toEqual([]);
    });
});

describe('races with real connections', () => {
    it('two offers for one customer at once: one agreement, the other ALREADY_OFFERED', async () => {
        const { userId, actor } = await people();
        const first = manual({ userId, lines: [await lineOf(V.VENUE)] });
        const second = manual({ userId, lines: [await lineOf(V.EXPERIENCE)] });
        let racing: Promise<PromiseSettledResult<unknown>[]> = Promise.resolve([]);

        await getServiceTestDb().transaction(async (tx) => {
            await tx.execute(sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`);
            racing = Promise.allSettled([offer(actor, first), offer(actor, second)]);
            await waitForBlockedBackends(2);
        });
        const results = await racing;

        expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
        const lost = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        expect(lost?.reason).toMatchObject({ reason: 'AGREEMENT_ALREADY_OFFERED' });
        expect((await written(userId)).agreements).toHaveLength(1);
        expect(await installmentsOf(userId)).toHaveLength(1);
    });

    it('an ordinary purchase of a line vertical that commits mid-offer wins', async () => {
        const { userId, actor } = await people();
        const plan = await seedCoveragePlanVersion(getServiceTestDb(), V.VENUE);
        const request = manual({ userId, lines: [await lineOf(V.VENUE)] });
        let racing: Promise<unknown> = Promise.resolve();

        await getServiceTestDb().transaction(async (tx) => {
            await seedCoverageSubscription(tx, {
                userId,
                vertical: V.VENUE,
                planVersionId: plan.planVersionId,
                billingOptionId: plan.billingOptionId,
                status: 'PENDING_AUTHORIZATION'
            });
            racing = offer(actor, request).catch((error: unknown) => error);
            await waitForBlockedBackends(1);
        });

        expect(await racing).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
        });
        expect((await written(userId)).agreements).toEqual([]);
        expect(await rowsOf(userId)).toHaveLength(1);
        expect(await installmentsOf(userId)).toEqual([]);
    });
});
