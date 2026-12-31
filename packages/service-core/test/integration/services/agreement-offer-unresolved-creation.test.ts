/**
 * HOS-4543 / HOS-4546 (AC-19.8): a payer abandoned by the window expiry while its creation was
 * never answered may still hold a preapproval at Mercado Pago with no link here. Nothing may
 * report the offer closed until the creations sweep settles it.
 */
import * as db from '@repo/db';
import type { AuthorizeInput } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { authorizeAgreement } from '../../../src/services/billing/agreement/authorize-agreement.service.js';
import { continueWithoutAgreement } from '../../../src/services/billing/agreement/continue-without-agreement.service.js';
import { expireAgreementOffers } from '../../../src/services/billing/agreement/expire-agreement-offers.service.js';
import { withdrawAgreement } from '../../../src/services/billing/agreement/withdraw-agreement.service.js';
import { runCreationsSweep } from '../../../src/services/billing/reconciliation/creations/creations-sweep.service.js';
import { handleUnknownAuthorization } from '../../../src/services/billing/reconciliation/handle-unknown-authorization.service.js';
import { runOurCancellationRetry } from '../../../src/services/billing/reconciliation/sweep/our-cancellation-retry.js';
import { agreementFixtureNow } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementOf,
    blockOf,
    day,
    offered,
    stateOf,
    sweepWindows
} from './support/agreement-expiry-fixtures.js';
import { retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { cleanOffers } from './support/agreement-offer-harness.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';

beforeAll(seedBillingDeadlines);
afterEach(async () => {
    await cleanOffers();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const SITE_URL = 'https://example.test';
const CLOSING = 'AGREEMENT_RESPONSE_CLOSING';

/**
 * An offer whose only attempt was abandoned by S3 with its creation unanswered.
 *
 * @param input.landed - Whether the provider did create the preapproval before the answer was lost
 */
async function abandonedUnanswered(input: { readonly landed: boolean }) {
    const o = await offered();
    const provider = new FakePaymentProvider({
        clock: o.clock,
        idNamespace: crypto.randomUUID(),
        honestAbout: [{ lie: 'M1', why: 'the case needs the lost creation to land' }]
    });
    const authorize = provider.authorize.bind(provider);
    let lost: AuthorizeInput | undefined;
    vi.spyOn(provider, 'authorize').mockImplementationOnce(async (request) => {
        lost = request;
        if (input.landed) await authorize(request);
        throw new Error('timeout');
    });
    const ports = { ...o.ports, provider };
    await expect(
        authorizeAgreement(
            {
                agreementId: o.agreementId,
                versionId: o.versionId,
                via: { kind: 'SESSION', actorUserId: o.userId },
                payerEmail: `${o.userId}@example.test`
            },
            { ...ports, siteUrl: SITE_URL }
        )
    ).rejects.toThrow();
    await sweepWindows(o, day(4));
    const [payer] = await getServiceTestDb()
        .select()
        .from(db.subscriptions)
        .where(
            db.and(
                db.eq(db.subscriptions.userId, o.userId),
                db.eq(db.subscriptions.class, 'ACUERDO')
            )
        );
    expect(payer?.status).toBe('ABANDONED');

    const cancel = vi.spyOn(provider, 'cancel');
    const search = vi.spyOn(provider, 'searchAuthorizations');
    return {
        o,
        ports,
        provider,
        /** The request whose answer was lost, to replay it at the provider. */
        lostRequest: () => {
            if (!lost) throw new Error('nothing was sent');
            return lost;
        },
        cancel,
        search,
        payerId: payer?.id ?? '',
        /** The creations sweep, with no pending row of another case in its page. */
        sweep: async (at: Date) => {
            o.clock.set({ at });
            vi.spyOn(db.creationSweepModel, 'listPendingCreationPage').mockResolvedValue([]);
            return runCreationsSweep({}, { provider, clock: o.clock, returnUrl: SITE_URL });
        },
        expire: async (at: Date) => {
            o.clock.set({ at });
            await expireAgreementOffers({ dryRun: false }, ports);
        },
        press: () =>
            continueWithoutAgreement(
                {
                    agreementId: o.agreementId,
                    actor: { userId: o.userId, impersonated: false },
                    request: {
                        versionId: o.versionId,
                        requestId: crypto.randomUUID(),
                        confirmed: true
                    }
                },
                { ...ports, recipients: async () => [] }
            )
    };
}

const linksOf = (subscriptionId: string) =>
    getServiceTestDb()
        .select()
        .from(db.providerLinks)
        .where(db.eq(db.providerLinks.subscriptionId, subscriptionId));

/** The reconciliation sweep's retry of our decided cancellations, over one row only. */
async function retryCancellations(
    c: Awaited<ReturnType<typeof abandonedUnanswered>>,
    at: Date
): Promise<void> {
    c.o.clock.set({ at });
    const page = db.reconciliationInventoryModel.listCancellationRetryPage.bind(
        db.reconciliationInventoryModel
    );
    let read = false;
    const spy = vi
        .spyOn(db.reconciliationInventoryModel, 'listCancellationRetryPage')
        .mockImplementation(async (query) => {
            if (read) return [];
            read = true;
            return (await page({ ...query, afterSubscriptionId: undefined, limit: 10_000 })).filter(
                (row) => row.subscription.id === c.payerId
            );
        });
    await runOurCancellationRetry(
        { correlationId: crypto.randomUUID(), pageSize: 100_000 },
        {
            provider: c.provider,
            clock: c.o.clock,
            beforeCancelNotice: { beforeCancel: async () => 'SENT' as const }
        }
    );
    spy.mockRestore();
}

/** The preapproval shows up after the offer closed, and its first notice links it. */
async function appearsLate(c: Awaited<ReturnType<typeof abandonedUnanswered>>, at: Date) {
    c.o.clock.set({ at });
    const { authorizationId } = await c.provider.authorize(c.lostRequest());
    await c.provider.approve({ authorizationId });
    const notice = await handleUnknownAuthorization(
        {
            authorizationId,
            arrival: { kind: 'AUTHORIZATION' },
            correlationId: crypto.randomUUID()
        },
        { provider: c.provider, clock: c.o.clock }
    );
    expect(notice).toMatchObject({ outcome: 'RELINKED', subscriptionId: c.payerId });
    return authorizationId;
}

const statusAt = async (
    c: Awaited<ReturnType<typeof abandonedUnanswered>>,
    authorizationId: string
) => (await c.provider.readAuthorization({ authorizationId })).snapshot.status;

const decisionsOf = (subscriptionId: string) =>
    getServiceTestDb()
        .select()
        .from(db.domainEvent)
        .where(
            db.and(
                db.eq(db.domainEvent.entityId, subscriptionId),
                db.eq(db.domainEvent.eventType, 'subscription.provider_cancellation_decided')
            )
        );

describe('AC-19.8 an abandoned attempt whose creation is unresolved', () => {
    it('keeps "continue without" CLOSING until the sweep settles it, then closes alone', async () => {
        const c = await abandonedUnanswered({ landed: false });
        c.o.clock.set({ at: day(5) });

        expect(await c.press()).toEqual({ status: 'CLOSING' });
        expect((await stateOf(c.o.versionId))?.exitCompletedAt).toBeNull();
        expect(await blockOf(c.o.userId, day(5))).toBe(CLOSING);

        await c.sweep(day(5));
        await c.expire(day(5));

        expect((await stateOf(c.o.versionId))?.exitCompletedAt).not.toBeNull();
        expect(await blockOf(c.o.userId, day(5))).toBeNull();
    });

    it('keeps an expired offer CLOSING before and after the job closes it', async () => {
        const c = await abandonedUnanswered({ landed: false });

        expect(await blockOf(c.o.userId, day(16))).toBe(CLOSING);
        await c.expire(day(16));

        expect((await agreementOf(c.o.agreementId))?.endReason).toBe('OFFER_EXPIRED');
        expect((await stateOf(c.o.versionId))?.exitCompletedAt).toBeNull();
        expect(await blockOf(c.o.userId, day(16))).toBe(CLOSING);
    });

    it('keeps blocking after a staff withdrawal', async () => {
        const c = await abandonedUnanswered({ landed: false });
        c.o.clock.set({ at: day(5) });

        await withdrawAgreement({ actor: c.o.actor, agreementId: c.o.agreementId }, c.ports);
        expect(await blockOf(c.o.userId, day(5))).toBe(CLOSING);

        await c.sweep(day(5));
        expect(await blockOf(c.o.userId, day(5))).toBeNull();
    });

    it('links and cancels the preapproval the sweep finds', async () => {
        const c = await abandonedUnanswered({ landed: true });
        c.o.clock.set({ at: day(5) });
        await c.press();

        await c.sweep(day(5));

        const [link] = await linksOf(c.payerId);
        expect(link?.cancelledSeenAt).not.toBeNull();
        expect(c.cancel).toHaveBeenCalledWith({ authorizationId: link?.providerId });
        expect(await blockOf(c.o.userId, day(5))).toBeNull();
    });

    it('stays CLOSING while the found preapproval cannot be cancelled', async () => {
        const c = await abandonedUnanswered({ landed: true });
        c.o.clock.set({ at: day(5) });
        await c.press();
        c.cancel.mockRejectedValue(new Error('timeout'));

        await c.sweep(day(5));
        await c.expire(day(5));
        expect(await blockOf(c.o.userId, day(5))).toBe(CLOSING);
        expect((await stateOf(c.o.versionId))?.exitCompletedAt).toBeNull();

        c.cancel.mockRestore();
        await c.sweep(day(5));
        await c.expire(day(5));
        expect(await blockOf(c.o.userId, day(5))).toBeNull();
    });

    it('never reads a failed search as absence', async () => {
        const c = await abandonedUnanswered({ landed: false });
        c.o.clock.set({ at: day(5) });
        await c.press();
        c.search.mockRejectedValue(new Error('provider down'));

        const summary = await c.sweep(day(5));

        expect(summary.failures.map((failure) => failure.subscriptionId)).toContain(c.payerId);
        expect(await blockOf(c.o.userId, day(5))).toBe(CLOSING);
    });

    it('does not settle a creation younger than the search can see', async () => {
        const c = await abandonedUnanswered({ landed: false });
        c.o.clock.set({ at: day(5) });
        await c.press();

        await c.sweep(new Date(agreementFixtureNow.getTime() + 60_000));

        expect(c.search).not.toHaveBeenCalled();
        expect(await blockOf(c.o.userId, day(5))).toBe(CLOSING);
    });

    it('cancels a preapproval authorized after the sweep found nothing', async () => {
        const c = await abandonedUnanswered({ landed: false });
        await c.sweep(day(16));
        await c.expire(day(16));
        const authorizationId = await appearsLate(c, day(17));

        await retryCancellations(c, day(17));

        expect(c.cancel).toHaveBeenCalledWith({ authorizationId });
        expect(await statusAt(c, authorizationId)).toBe('cancelled');
        expect((await agreementOf(c.o.agreementId))?.endReason).toBe('OFFER_EXPIRED');
        expect((await stateOf(c.o.versionId))?.exitCompletedAt).not.toBeNull();
        expect(await blockOf(c.o.userId, day(17))).toBeNull();
    });

    it('marks it for the team instead of cancelling once the retry window passed', async () => {
        const c = await abandonedUnanswered({ landed: false });
        await c.sweep(day(16));
        const authorizationId = await appearsLate(c, day(20));

        await retryCancellations(c, day(20));

        expect(c.cancel).not.toHaveBeenCalled();
        expect(await statusAt(c, authorizationId)).not.toBe('cancelled');
        const marks = await getServiceTestDb()
            .select()
            .from(db.reconciliationMarks)
            .where(db.eq(db.reconciliationMarks.subscriptionId, c.payerId));
        expect(marks.map((mark) => mark.reason)).toContain('CANCELACION_SIN_CONFIRMAR');
    });

    it('keeps what a creation answered when it flags it as settled', async () => {
        const c = await abandonedUnanswered({ landed: false });
        const stored = {
            outcome: 'THROTTLED_BY_PROVIDER',
            code: 'RATE_LIMITED',
            payerEmail: 'previous@example.test'
        };
        await getServiceTestDb()
            .update(db.idempotencyKeys)
            .set({ result: stored, completedAt: agreementFixtureNow })
            .where(db.eq(db.idempotencyKeys.subjectId, c.payerId));

        c.o.clock.set({ at: day(5) });
        await c.press();
        await c.sweep(day(5));

        const keys = await getServiceTestDb()
            .select()
            .from(db.idempotencyKeys)
            .where(db.eq(db.idempotencyKeys.subjectId, c.payerId));
        expect(keys.map((key) => key.result)).toEqual([{ ...stored, settledBySweep: true }]);
        expect(await blockOf(c.o.userId, day(5))).toBeNull();
    });

    it('leaves a decision the retry can act on when its own cancellation fails', async () => {
        const c = await abandonedUnanswered({ landed: true });
        c.cancel.mockRejectedValue(new Error('timeout'));
        await c.sweep(day(5));
        const [link] = await linksOf(c.payerId);
        c.cancel.mockRestore();

        await retryCancellations(c, day(5));

        expect(await statusAt(c, link?.providerId ?? '')).toBe('cancelled');
        // The row was already ABANDONED: the decision records no state change of its own.
        expect((await decisionsOf(c.payerId)).map((event) => event.changes)).toEqual([[]]);
    });

    it('retries the linked preapproval even when the search no longer returns it', async () => {
        const c = await abandonedUnanswered({ landed: true });
        c.o.clock.set({ at: day(5) });
        await c.press();
        c.cancel.mockRejectedValue(new Error('timeout'));
        await c.sweep(day(5));
        c.search.mockResolvedValue({ authorizations: [] });

        await c.sweep(day(5));
        await c.expire(day(5));

        const [link] = await linksOf(c.payerId);
        expect(link?.cancelledSeenAt).toBeNull();
        expect(await blockOf(c.o.userId, day(5))).toBe(CLOSING);
    });

    it('ignores another authorization of the same payer email', async () => {
        const c = await abandonedUnanswered({ landed: false });
        c.o.clock.set({ at: day(5) });
        await c.press();
        const other = await c.provider.authorize({
            ...c.lostRequest(),
            reference: crypto.randomUUID()
        });

        await c.sweep(day(5));

        expect(await statusAt(c, other.authorizationId)).not.toBe('cancelled');
        expect(await blockOf(c.o.userId, day(5))).toBeNull();
    });
});
