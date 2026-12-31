/**
 * HOS-4543 / HOS-4546 (AC-19.8): a payer abandoned by the window expiry while its creation was
 * never answered may still hold a preapproval at Mercado Pago with no link here. Nothing may
 * report the offer closed until the creations sweep settles it.
 */
import * as db from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { authorizeAgreement } from '../../../src/services/billing/agreement/authorize-agreement.service.js';
import { continueWithoutAgreement } from '../../../src/services/billing/agreement/continue-without-agreement.service.js';
import { expireAgreementOffers } from '../../../src/services/billing/agreement/expire-agreement-offers.service.js';
import { withdrawAgreement } from '../../../src/services/billing/agreement/withdraw-agreement.service.js';
import { runCreationsSweep } from '../../../src/services/billing/reconciliation/creations/creations-sweep.service.js';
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
    vi.spyOn(provider, 'authorize').mockImplementationOnce(async (request) => {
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
});
