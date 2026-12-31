/**
 * HOS-4547 (A8.5: AC-21.4, AC-21.5, AC-21.7): an offer that had activation blockers tells its
 * customer once, when they are gone, with or without recorded interest, and no evaluator adds a
 * second mail or a reissued installment.
 */
import * as db from '@repo/db';
import { VerticalEnum as V } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
    AGREEMENT_READY_TEMPLATE,
    isAgreementReadyNoticeCurrent
} from '../../../src/services/billing/agreement/agreement-ready-notice.js';
import { lockCustomerRow } from '../../../src/services/billing/agreement/lock-customer-row.js';
import { recordAgreementInterest } from '../../../src/services/billing/agreement/record-agreement-interest.service.js';
import { reevaluateAgreementReadiness } from '../../../src/services/billing/agreement/reevaluate-agreement-readiness.service.js';
import { replaceAgreementOffer } from '../../../src/services/billing/agreement/replace-agreement-offer.service.js';
import { withdrawAgreement } from '../../../src/services/billing/agreement/withdraw-agreement.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    day,
    endTitle,
    jobFor,
    MANUAL,
    offered,
    stateOf,
    sweepWindows,
    title
} from './support/agreement-expiry-fixtures.js';
import {
    holdTransaction,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import { offerRequest } from './support/agreement-offer-fixtures.js';
import { cleanOffers, lineOf, offer, people } from './support/agreement-offer-harness.js';
import { termsOf } from './support/agreement-publish-fixtures.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';
import { seedPermanentGrant } from './support/permanent-grant-fixtures.js';

beforeAll(seedBillingDeadlines);
afterEach(async () => {
    await cleanOffers();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

/** An offer made while the customer already holds a venue title. */
async function waiting(over: Partial<Parameters<typeof offerRequest>[0]> = {}) {
    const { userId, actor } = await people();
    const titleId = await title(userId, day(-1));
    const request = offerRequest({ userId, lines: [await lineOf(V.VENUE)], ...over });
    const { agreementId, versionId } = await offer(actor, request);
    return { userId, actor, agreementId, versionId, titleId, ...jobFor(agreementId) };
}

const readyMails = async (userId: string) =>
    (
        await getServiceTestDb()
            .select()
            .from(db.emailOutbox)
            .where(db.eq(db.emailOutbox.recipientUserId, userId))
    ).filter((row) => row.template === AGREEMENT_READY_TEMPLATE);

const interest = (o: { userId: string; agreementId: string; versionId: string }, at: Date) =>
    recordAgreementInterest(
        {
            agreementId: o.agreementId,
            actor: { userId: o.userId, impersonated: false },
            request: { versionId: o.versionId, requestId: crypto.randomUUID() }
        },
        { now: () => at, recipients: async () => [] }
    );

describe('AC-21.4 one readiness mail per version', () => {
    it.each([
        ['without interest', false],
        ['with interest', true]
    ])('is queued once on release %s, and later interest adds none', async (_n, early) => {
        const o = await waiting();
        if (early) await interest(o, day(1));
        expect(await readyMails(o.userId)).toEqual([]);

        await endTitle(o.titleId);
        await o.run(day(2));
        await interest(o, day(3));
        await o.run(day(4));

        const mails = await readyMails(o.userId);
        expect(mails).toHaveLength(1);
        expect(mails[0]?.payload).toMatchObject({
            agreementId: o.agreementId,
            versionId: o.versionId,
            accountUnclaimed: false
        });
    });

    it('is not sent for an offer that never had a blocker', async () => {
        const o = await offered();

        await o.run(day(1));
        await interest(o, day(2));
        await reevaluateAgreementReadiness({ customerUserId: o.userId }, o.ports);

        expect(await readyMails(o.userId)).toEqual([]);
    });

    it('is queued by a title event, and concurrent evaluators still send one', async () => {
        const o = await waiting();
        await endTitle(o.titleId);
        o.clock.set({ at: day(2) });
        const held = holdTransaction((tx) => lockCustomerRow({ tx, userId: o.userId }));
        await held.ready;

        const racers = Promise.all([
            reevaluateAgreementReadiness({ customerUserId: o.userId }, o.ports),
            reevaluateAgreementReadiness({ customerUserId: o.userId }, o.ports),
            o.run(day(2))
        ]);
        await waitForLockWaiters(3);
        await held.release();
        await racers;

        expect(await readyMails(o.userId)).toHaveLength(1);
        expect((await stateOf(o.versionId))?.responseExpiresAt).toEqual(day(16));
    });

    it.each([
        ['the signup freeze', 'freeze'],
        ['a permanent grant', 'grant']
    ] as const)('restarts the window but not the mail around %s', async (_n, kind) => {
        const o = await offered();
        const d = getServiceTestDb();
        let release: () => Promise<unknown>;
        if (kind === 'freeze') {
            await d.insert(db.platformSettings).values({
                key: 'billing.paidSignupsFreeze',
                value: { frozen: true },
                updatedBy: o.actor.id
            });
            release = () =>
                d
                    .delete(db.platformSettings)
                    .where(db.eq(db.platformSettings.key, 'billing.paidSignupsFreeze'));
        } else {
            const { grantId } = await seedPermanentGrant(d, {
                beneficiaryUserId: o.userId,
                grantedBy: o.actor.id,
                anchors: [{ vertical: 'venue' }]
            });
            release = () =>
                d
                    .update(db.permanentGrants)
                    .set({
                        revokedAt: day(2),
                        revokedBy: o.actor.id,
                        revocationReason: 'withdrawn'
                    })
                    .where(db.eq(db.permanentGrants.id, grantId));
        }
        await o.run(day(2));
        expect((await stateOf(o.versionId))?.responseExpiresAt).toBeNull();
        await release();
        await o.run(day(3));
        expect((await stateOf(o.versionId))?.responseExpiresAt).toEqual(day(17));
        expect(await readyMails(o.userId)).toHaveLength(1);

        // A later blocker and a second release reopen the window, never the mail.
        const later = await title(o.userId, day(4));
        await o.run(day(4));
        await endTitle(later);
        await o.run(day(30));
        expect((await stateOf(o.versionId))?.responseExpiresAt).toEqual(day(44));
        expect(await readyMails(o.userId)).toHaveLength(1);
    });

    it('tells each of two offers in a row once, and no longer announces the replaced one', async () => {
        const o = await waiting();
        await endTitle(o.titleId);
        await o.run(day(2));
        const [first] = await readyMails(o.userId);
        const current = () =>
            isAgreementReadyNoticeCurrent({ payload: first?.payload, now: day(3) });
        expect(await current()).toBe(true);

        const again = await title(o.userId, day(3));
        const terms = await termsOf(o.versionId, { amountMinor: 60_000 });
        o.clock.set({ at: day(3) });
        const replaced = await replaceAgreementOffer(
            { actor: o.actor, agreementId: o.agreementId, terms },
            { ...o.ports, clock: o.clock }
        );
        expect(await current()).toBe(false);

        await endTitle(again);
        await o.run(day(4));

        const versions = (await readyMails(o.userId)).map(
            (row) => (row.payload as { versionId: string }).versionId
        );
        expect(versions.sort()).toEqual([o.versionId, replaced.versionId].sort());
    });

    it('is no longer current once the offer is withdrawn', async () => {
        const o = await waiting();
        await endTitle(o.titleId);
        await o.run(day(2));
        const [mail] = await readyMails(o.userId);
        o.clock.set({ at: day(3) });

        await withdrawAgreement(
            { actor: o.actor, agreementId: o.agreementId },
            { ...o.ports, clock: o.clock }
        );

        expect(await isAgreementReadyNoticeCurrent({ payload: mail?.payload, now: day(3) })).toBe(
            false
        );
    });

    it.each([
        ['ended with its service', true],
        ['closed without any service date', false]
    ])('states the coverage gap only for a title that %s', async (_n, ended) => {
        const o = await waiting();
        await getServiceTestDb()
            .update(db.subscriptions)
            .set({ status: 'CANCELLED', serviceEndsAt: ended ? day(1) : null })
            .where(db.eq(db.subscriptions.id, o.titleId));

        await o.run(day(2));

        expect((await readyMails(o.userId))[0]?.payload).toMatchObject({
            previousTitleEnded: ended
        });
    });

    it('is no longer current once the deadline passed', async () => {
        const o = await waiting();
        await endTitle(o.titleId);
        await o.run(day(2));
        const [mail] = await readyMails(o.userId);

        expect(await isAgreementReadyNoticeCurrent({ payload: mail?.payload, now: day(30) })).toBe(
            false
        );
    });
});

describe('AC-21.4 a MANUAL offer tells on issuance only', () => {
    it('sends it when the released offer is issued', async () => {
        const o = await waiting(MANUAL);
        await endTitle(o.titleId);

        await o.run(day(2));
        await o.run(day(3));

        expect(await readyMails(o.userId)).toHaveLength(1);
        const payers = await getServiceTestDb()
            .select()
            .from(db.subscriptions)
            .where(db.eq(db.subscriptions.agreementVersionId, o.versionId));
        expect(payers.filter((row) => row.class === 'ACUERDO')).toHaveLength(1);
    });

    it('neither reissues nor tells after a lapsed installment and a later blocker', async () => {
        const o = await offered(MANUAL);
        await sweepWindows(o, day(9));
        const later = await title(o.userId, day(10));
        await o.run(day(10));
        expect((await stateOf(o.versionId))?.waitingForTitles).toBe(true);

        await endTitle(later);
        await o.run(day(11));

        expect(await readyMails(o.userId)).toEqual([]);
        const payers = await getServiceTestDb()
            .select()
            .from(db.subscriptions)
            .where(db.eq(db.subscriptions.agreementVersionId, o.versionId));
        expect(payers.filter((row) => row.class === 'ACUERDO')).toHaveLength(1);
    });
});
