/** HOS-3350 (A3.11): the account an agreement is offered to, and what a refused offer leaves. */
import { agreementModel, eq, sql, subscriptions, users } from '@repo/db';
import { VerticalEnum as V } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { assertVerticalNotInAgreement } from '../../../src/services/billing/agreement/assert-vertical-not-in-agreement.js';
import { agreementFixtureNow } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { agreementStaff, offerRequest } from './support/agreement-offer-fixtures.js';
import { cleanOffers, lineOf, offer, people, written } from './support/agreement-offer-harness.js';
import { seedCoveragePlanVersion, seedCoverageSubscription } from './support/coverage-fixtures.js';
import { waitForBlockedBackends } from './support/lock-waiters.js';

afterEach(cleanOffers);
afterAll(closeServiceTestPool);

describe('AC-18.9 the account of the customer', () => {
    const UNAVAILABLE = { code: 'VALIDATION_ERROR', reason: 'AGREEMENT_CUSTOMER_UNAVAILABLE' };

    it.each([
        ['banned', { banned: true }],
        ['a system account', { isSystemAccount: true }],
        ['closed', { deletedAt: agreementFixtureNow }]
    ])('refuses an account that is %s', async (_name, patch) => {
        const { userId, actor } = await people();
        await getServiceTestDb().update(users).set(patch).where(eq(users.id, userId));

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }))
        ).rejects.toMatchObject(UNAVAILABLE);
        expect((await written(userId)).agreements).toEqual([]);
    });

    it('answers 404 for a customer that does not exist', async () => {
        const { actor } = await people();

        await expect(
            offer(
                actor,
                offerRequest({ userId: crypto.randomUUID(), lines: [await lineOf(V.VENUE)] })
            )
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it.each([
        ['open', {}, (id: string) => id],
        ['open, with the id in capitals', {}, (id: string) => id.toUpperCase()],
        ['banned, which it does not tell', { banned: true }, (id: string) => id]
    ])('refuses an offer to the own account of the staff member: %s', async (_name, patch, asActor) => {
        const { userId } = await people();
        const db = getServiceTestDb();
        if (Object.keys(patch).length > 0)
            await db.update(users).set(patch).where(eq(users.id, userId));

        const refusal = await offer(
            agreementStaff(asActor(userId)),
            offerRequest({ userId, lines: [await lineOf(V.VENUE)] })
        ).catch((error: unknown) => error);

        expect(refusal).toMatchObject({
            code: 'FORBIDDEN',
            reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN',
            details: undefined
        });
        expect((await written(userId)).agreements).toEqual([]);
    });

    /** Runs an offer against a holder of the account row, as the account removal is. */
    async function offerBehind(input: {
        readonly userId: string;
        readonly offered: () => Promise<unknown>;
        readonly patch?: Partial<typeof users.$inferInsert>;
        readonly afterWait?: () => void;
    }): Promise<unknown> {
        let racing: Promise<unknown> = Promise.resolve();
        await getServiceTestDb().transaction(async (tx) => {
            await tx.execute(sql`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`);
            racing = input.offered().catch((error: unknown) => error);
            await waitForBlockedBackends(1);
            if (input.patch)
                await tx.update(users).set(input.patch).where(eq(users.id, input.userId));
            input.afterWait?.();
        });
        return racing;
    }

    it('refuses an account closed while the offer waited for its lock', async () => {
        const { userId, actor } = await people();
        const request = offerRequest({ userId, lines: [await lineOf(V.VENUE)] });

        const answer = await offerBehind({
            userId,
            offered: () => offer(actor, request),
            patch: { deletedAt: agreementFixtureNow }
        });

        expect(answer).toMatchObject(UNAVAILABLE);
        expect((await written(userId)).agreements).toEqual([]);
    });

    it('measures a timed ban when the lock is granted, not before', async () => {
        const { userId, actor } = await people();
        const banExpires = new Date(agreementFixtureNow.getTime() + 60_000);
        await getServiceTestDb()
            .update(users)
            .set({ banned: true, banExpires })
            .where(eq(users.id, userId));
        const request = offerRequest({ userId, lines: [await lineOf(V.VENUE)] });
        let now = agreementFixtureNow;

        const answer = await offerBehind({
            userId,
            offered: () => offer(actor, request, { now: () => now }),
            afterWait: () => {
                now = new Date(banExpires.getTime() + 1);
            }
        });

        expect(answer).toHaveProperty('agreementId');
    });
});

describe('a refused or failed offer leaves nothing', () => {
    it('refuses an amount below the provider floor', async () => {
        const { userId, actor } = await people();

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)], amountMinor: 1 }))
        ).rejects.toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE'
        });
        expect((await written(userId)).agreements).toEqual([]);
    });

    it('rolls back what it had inserted when a later write fails', async () => {
        const { userId, actor } = await people();
        const insertOffer = agreementModel.insertOffer.bind(agreementModel);
        vi.spyOn(agreementModel, 'insertOffer').mockImplementationOnce(async (input) => {
            await insertOffer(input);
            throw new Error('connection lost');
        });

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }))
        ).rejects.toThrow('connection lost');
        expect(await written(userId)).toEqual({ agreements: [], versions: [] });
    });
});

describe('an ordinary subscription keeps its behaviour', () => {
    async function subscribed(vertical: V) {
        const context = await people();
        const db = getServiceTestDb();
        const plan = await seedCoveragePlanVersion(db, vertical);
        await seedCoverageSubscription(db, {
            userId: context.userId,
            vertical,
            planVersionId: plan.planVersionId,
            billingOptionId: plan.billingOptionId,
            status: 'ACTIVE'
        });
        const rows = () =>
            db.select().from(subscriptions).where(eq(subscriptions.userId, context.userId));
        return { ...context, rows };
    }

    it('is untouched by an offer over another vertical, which stays open to signups', async () => {
        const { userId, actor, rows } = await subscribed(V.EXPERIENCE);
        const before = await rows();

        await offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }));

        expect(await rows()).toEqual(before);
        // A CARD offer covers nothing yet: the customer may still buy that vertical.
        await expect(
            assertVerticalNotInAgreement({ userId, vertical: V.VENUE })
        ).resolves.toBeUndefined();
    });

    it('refuses an offer over its own vertical', async () => {
        const { userId, actor, rows } = await subscribed(V.VENUE);
        const [row] = await rows();

        await expect(
            offer(actor, offerRequest({ userId, lines: [await lineOf(V.VENUE)] }))
        ).rejects.toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
            details: { blocking: [{ kind: 'SUBSCRIPTION', id: row?.id, vertical: 'venue' }] }
        });
        expect((await written(userId)).agreements).toEqual([]);
        expect(await rows()).toEqual([row]);
    });
});
