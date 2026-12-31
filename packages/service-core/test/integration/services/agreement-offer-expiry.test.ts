/**
 * HOS-4543 (A8.4: AC-19.7, AC-19.8, AC-21.5): the response window of an offer. It runs only while
 * nothing blocks the activation, and an expired offer is closed without leaving a charge open.
 */
import * as db from '@repo/db';
import { VerticalEnum as V } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { runAgreementConsistencyCheck } from '../../../src/services/billing/agreement/agreement-consistency-check.js';
import { readAgreementPublicationBlock } from '../../../src/services/billing/agreement/agreement-publication-policy.js';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import { authorizeAgreement } from '../../../src/services/billing/agreement/authorize-agreement.service.js';
import { expireAgreementOffers } from '../../../src/services/billing/agreement/expire-agreement-offers.service.js';
import { lockCustomerRow } from '../../../src/services/billing/agreement/lock-customer-row.js';
import { recordAgreementInterest } from '../../../src/services/billing/agreement/record-agreement-interest.service.js';
import { replaceAgreementOffer } from '../../../src/services/billing/agreement/replace-agreement-offer.service.js';
import { expireAuthorizationWindows } from '../../../src/services/billing/subscription/expire-authorization-windows.service.js';
import { agreementFixtureNow } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementClock,
    holdTransaction,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import { linkRow, seedLink } from './support/agreement-link-fixtures.js';
import { offerRequest } from './support/agreement-offer-fixtures.js';
import {
    cleanOffers,
    lineOf,
    offer,
    people,
    untouchedProvider
} from './support/agreement-offer-harness.js';
import { termsOf } from './support/agreement-publish-fixtures.js';
import { seedTitleSubscription } from './support/agreement-title-fixtures.js';
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';
import { noTouristVip } from './support/tourist-vip.js';

beforeAll(seedBillingDeadlines);
afterEach(async () => {
    await cleanOffers();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;
const day = (n: number) => new Date(agreementFixtureNow.getTime() + n * DAY_MS);
const MANUAL = { paymentMethod: 'MANUAL', graceDays: null } as const;

/** A committed offer over venues, with the hourly job on a movable clock. */
async function offered(over: Partial<Parameters<typeof offerRequest>[0]> = {}) {
    const { userId, actor } = await people();
    const request = offerRequest({ userId, lines: [await lineOf(V.VENUE)], ...over });
    const { agreementId, versionId } = await offer(actor, request);
    return { userId, actor, agreementId, versionId, ...jobFor(agreementId) };
}

function jobFor(agreementId: string) {
    const clock = agreementClock();
    const provider = untouchedProvider;
    const ports = {
        provider,
        clock,
        beforeCancelNotice: { beforeCancel: async () => 'SENT' as const }
    };
    return {
        clock,
        ports,
        async run(at: Date) {
            clock.set({ at });
            const result = await expireAgreementOffers({ dryRun: false }, ports);
            expect(result.failedAgreementIds).not.toContain(agreementId);
            return result.agreementIds.includes(agreementId);
        }
    };
}

const stateOf = async (versionId: string) => {
    const [state] = await getServiceTestDb()
        .select()
        .from(db.agreementResponseStates)
        .where(db.eq(db.agreementResponseStates.agreementVersionId, versionId));
    return state;
};
const agreementOf = async (agreementId: string) => {
    const [row] = await getServiceTestDb()
        .select()
        .from(db.agreements)
        .where(db.eq(db.agreements.id, agreementId));
    return row;
};
const blockOf = (userId: string, now: Date) =>
    readAgreementPublicationBlock({ tx: getServiceTestDb(), userId, now });

/** A venue title of the customer, created at a chosen instant. */
async function title(userId: string, createdAt: Date) {
    const seeded = await seedTitleSubscription({ userId, vertical: 'venue' });
    await getServiceTestDb()
        .update(db.subscriptions)
        .set({ createdAt })
        .where(db.eq(db.subscriptions.id, seeded.id));
    return seeded.id;
}
const endTitle = (id: string) =>
    getServiceTestDb()
        .update(db.subscriptions)
        .set({ status: 'CANCELLED' })
        .where(db.eq(db.subscriptions.id, id));

const liveRows = async (userId: string) => {
    const rows = await getServiceTestDb()
        .select()
        .from(db.subscriptions)
        .where(db.eq(db.subscriptions.userId, userId));
    return rows.map((row) => row.status);
};

describe('A8-EXPIRY the offer and its replacement start the clock in their own write', () => {
    it.each([
        ['CARD', {}],
        ['MANUAL', MANUAL]
    ] as const)('a free %s offer opens a window of linkExpiryDays', async (_method, terms) => {
        const o = await offered(terms);

        expect(await stateOf(o.versionId)).toMatchObject({
            waitingForTitles: false,
            responseExpiresAt: day(14),
            readyAt: agreementFixtureNow
        });
    });

    it.each([
        ['CARD', {}],
        ['MANUAL', MANUAL]
    ] as const)('a %s offer over an existing title waits without a deadline', async (_m, terms) => {
        const { userId, actor } = await people();
        await title(userId, day(-1));
        const { versionId } = await offer(
            actor,
            offerRequest({ userId, lines: [await lineOf(V.VENUE)], ...terms })
        );

        expect(await stateOf(versionId)).toMatchObject({
            waitingForTitles: true,
            responseExpiresAt: null,
            readyAt: null
        });
    });

    it('a replacement starts the window of the new version', async () => {
        const o = await offered();
        const terms = await termsOf(o.versionId, { amountMinor: 60_000 });
        o.clock.set({ at: day(3) });

        const replaced = await replaceAgreementOffer(
            { actor: o.actor, agreementId: o.agreementId, terms },
            { ...o.ports, clock: o.clock }
        );

        expect((await stateOf(replaced.versionId))?.responseExpiresAt).toEqual(day(17));
    });
});

describe('AC-21.5 the clock runs only while nothing blocks the activation', () => {
    it('pauses on a new blocker and every release starts a full window', async () => {
        const o = await offered();
        const first = await title(o.userId, day(2));

        expect(await o.run(day(2))).toBe(false);
        expect(await stateOf(o.versionId)).toMatchObject({
            waitingForTitles: true,
            responseExpiresAt: null
        });

        await endTitle(first);
        await o.run(day(5));
        expect((await stateOf(o.versionId))?.responseExpiresAt).toEqual(day(19));
        // Looking again while free restarts nothing.
        await o.run(day(6));
        expect((await stateOf(o.versionId))?.responseExpiresAt).toEqual(day(19));

        const second = await title(o.userId, day(7));
        await o.run(day(7));
        await endTitle(second);
        await o.run(day(40));
        expect(await stateOf(o.versionId)).toMatchObject({
            responseExpiresAt: day(54),
            readyAt: agreementFixtureNow
        });
        expect((await agreementOf(o.agreementId))?.status).toBe('OFFERED');
    });

    it('a deadline that passed while free is final: a later plan neither pauses nor restarts', async () => {
        const o = await offered();
        await title(o.userId, day(15));

        expect(await blockOf(o.userId, day(16))).toBeNull();
        expect(await o.run(day(16))).toBe(true);
        expect(await agreementOf(o.agreementId)).toMatchObject({
            status: 'WITHDRAWN',
            endReason: 'OFFER_EXPIRED'
        });
    });

    it('pauses instead of expiring over a blocker that predates the deadline', async () => {
        const o = await offered();
        await title(o.userId, day(13));

        expect(await blockOf(o.userId, day(16))).toBe('AGREEMENT_RESPONSE_REQUIRED');
        expect(await o.run(day(16))).toBe(false);
        expect(await stateOf(o.versionId)).toMatchObject({
            waitingForTitles: true,
            responseExpiresAt: null
        });
    });

    it('rechecks the titles under the customer lock before expiring', async () => {
        const o = await offered();
        const held = holdTransaction(async (tx) => {
            await lockCustomerRow({ tx, userId: o.userId });
        });
        await held.ready;
        const running = o.run(day(13));
        try {
            await waitForLockWaiters();
        } finally {
            await held.release();
        }
        expect(await running).toBe(false);
    });

    it('expires nothing that another act closed while the job waited', async () => {
        const o = await offered();
        const held = holdTransaction(async (tx) => {
            await lockAgreementScope({ tx, agreementId: o.agreementId });
            await tx
                .update(db.agreements)
                .set({ status: 'WITHDRAWN', endReason: 'WITHDRAWN', endedAt: day(1) })
                .where(db.eq(db.agreements.id, o.agreementId));
        });
        await held.ready;
        const running = o.run(day(20));
        try {
            await waitForLockWaiters();
        } finally {
            await held.release();
        }
        expect(await running).toBe(false);
        expect((await agreementOf(o.agreementId))?.endReason).toBe('WITHDRAWN');
    });
});

describe('AC-19.7 an expired offer closes through the safe closure', () => {
    it('stops blocking and refusing on time even before the job runs', async () => {
        const o = await offered();
        const { id: linkId } = await seedLink({ versionId: o.versionId, customerUserId: o.userId });

        expect(await blockOf(o.userId, day(13))).toBe('AGREEMENT_RESPONSE_REQUIRED');
        expect(await blockOf(o.userId, day(14))).toBeNull();
        await expect(
            recordAgreementInterest(
                {
                    agreementId: o.agreementId,
                    actor: { userId: o.userId, impersonated: false },
                    request: { versionId: o.versionId, requestId: crypto.randomUUID() }
                },
                { now: () => day(14), recipients: async () => [] }
            )
        ).rejects.toMatchObject({ reason: 'AGREEMENT_OFFER_EXPIRED' });
        await expect(
            authorizeAgreement(
                {
                    agreementId: o.agreementId,
                    versionId: o.versionId,
                    via: { kind: 'SESSION', actorUserId: o.userId },
                    payerEmail: 'payer@example.test'
                },
                { ...o.ports, clock: { now: () => day(14) }, siteUrl: 'https://example.test' }
            )
        ).rejects.toMatchObject({ reason: 'AGREEMENT_OFFER_EXPIRED' });

        expect(await o.run(day(14))).toBe(true);

        expect((await linkRow(linkId))?.revokedAt).not.toBeNull();
        expect(await stateOf(o.versionId)).toMatchObject({
            exitKind: 'EXPIRY',
            exitCompletedAt: day(14)
        });
        expect(await o.run(day(15))).toBe(false);
    });

    it('is run by the hourly agreement check', async () => {
        const o = await offered();
        o.clock.set({ at: day(20) });

        const result = await runAgreementConsistencyCheck(
            { now: day(20), dryRun: false },
            { offerExit: o.ports }
        );

        expect(result.offerExpiry?.agreementIds).toContain(o.agreementId);
    });

    it('lets a seven day installment outlive a shorter offer window', async () => {
        const o = await offered(MANUAL);
        await getServiceTestDb()
            .update(db.agreementResponseStates)
            .set({ responseExpiresAt: day(3) })
            .where(db.eq(db.agreementResponseStates.agreementVersionId, o.versionId));

        expect(await o.run(day(4))).toBe(false);
        expect(await blockOf(o.userId, day(4))).toBe('AGREEMENT_RESPONSE_REQUIRED');
        expect(await liveRows(o.userId)).toContain('PENDING_AUTHORIZATION');

        await sweepWindows(o, day(9));
        expect(await o.run(day(9))).toBe(true);
    });

    it('keeps a lapsed installment offer standing and reissues nothing', async () => {
        const o = await offered(MANUAL);
        const before = await liveRows(o.userId);

        await sweepWindows(o, day(9));
        expect(await o.run(day(9))).toBe(false);

        expect((await agreementOf(o.agreementId))?.status).toBe('OFFERED');
        expect(await liveRows(o.userId)).toEqual(before.map(() => 'ABANDONED'));
    });

    it('does not cancel a checkout on its last day', async () => {
        const f = await linkedAgreement({ state: 'PENDING', approved: false });
        await getServiceTestDb()
            .insert(db.agreementResponseStates)
            .values({
                agreementVersionId: f.versionId,
                waitingForTitles: false,
                responseExpiresAt: day(1)
            });
        const cancel = vi.spyOn(f.provider, 'cancel');
        const job = jobFor(f.agreementId);

        expect(await job.run(day(2))).toBe(false);
        expect(cancel).not.toHaveBeenCalled();
        expect((await agreementOf(f.agreementId))?.status).toBe('OFFERED');
    });

    it('stays CLOSING until an abandoned preapproval is confirmed cancelled', async () => {
        const f = await linkedAgreement({ state: 'PENDING', approved: false });
        // What the window expiry leaves when its cancel call fails.
        await getServiceTestDb()
            .update(db.subscriptions)
            .set({ status: 'ABANDONED' })
            .where(db.inArray(db.subscriptions.id, [f.payerId, ...f.childIds]));
        await getServiceTestDb()
            .insert(db.agreementResponseStates)
            .values({
                agreementVersionId: f.versionId,
                waitingForTitles: false,
                responseExpiresAt: day(1)
            });
        const cancel = vi.spyOn(f.provider, 'cancel').mockRejectedValue(new Error('timeout'));
        const ports = recordingPorts(f).ports;
        f.clock.set({ at: day(2) });

        expect(await blockOf(f.userId, day(2))).toBe('AGREEMENT_RESPONSE_CLOSING');
        await expireAgreementOffers({ dryRun: false }, ports);
        expect((await agreementOf(f.agreementId))?.endReason).toBe('OFFER_EXPIRED');
        expect((await stateOf(f.versionId))?.exitCompletedAt).toBeNull();
        expect(await blockOf(f.userId, day(2))).toBe('AGREEMENT_RESPONSE_CLOSING');

        cancel.mockRestore();
        await expireAgreementOffers({ dryRun: false }, ports);
        expect((await stateOf(f.versionId))?.exitCompletedAt).not.toBeNull();
        expect(await blockOf(f.userId, day(2))).toBeNull();
    });
});

/** S3 over this customer's rows only. */
async function sweepWindows(o: Awaited<ReturnType<typeof offered>>, at: Date) {
    const original = db.subscriptionModel.findExpiredAuthorizationWindows.bind(
        db.subscriptionModel
    );
    vi.spyOn(db.subscriptionModel, 'findExpiredAuthorizationWindows').mockImplementation(
        async (query) =>
            (await original({ ...query, limit: 10_000 })).filter(
                (row) => row.subscription.userId === o.userId
            )
    );
    o.clock.set({ at });
    const swept = await expireAuthorizationWindows(100, {
        ...o.ports,
        touristVipInheritance: noTouristVip
    });
    expect(swept).toMatchObject({ abandoned: 1 });
}
