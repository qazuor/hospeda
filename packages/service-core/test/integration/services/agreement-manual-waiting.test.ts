/**
 * HOS-4541 (AC-21.3, AC-12.6, AC-3.7): a MANUAL offer made over live titles stores its terms
 * only; it is issued once when they are released, and the first registration checks again.
 */
import * as db from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { PermissionEnum, VerticalEnum as V } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { expireAgreementOffers } from '../../../src/services/billing/agreement/expire-agreement-offers.service.js';
import { issueReadyManualAgreement } from '../../../src/services/billing/agreement/issue-ready-manual-agreement.service.js';
import {
    previewManualPaymentRegistration,
    registerManualPayment
} from '../../../src/services/billing/subscription/register-manual-payment.service.js';
import { agreementFixtureNow } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { capAt, ordinary } from './support/agreement-dry-run-fixtures.js';
import {
    closeLeftoverOffers,
    day,
    endTitle,
    jobFor,
    MANUAL,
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
import { seedBillingDeadlines } from './support/billing-deadline-fixtures.js';
import { seedPermanentGrant } from './support/permanent-grant-fixtures.js';
import { noTouristVip } from './support/tourist-vip.js';

const customers: string[] = [];
beforeAll(async () => {
    await seedBillingDeadlines();
    await closeLeftoverOffers();
});
afterEach(async () => {
    vi.restoreAllMocks();
    // Revoked, not deleted: the grant rows of these throwaway users stay.
    const beneficiaries = customers.splice(0);
    if (beneficiaries.length > 0)
        await getServiceTestDb()
            .update(db.permanentGrants)
            .set({
                revokedAt: agreementFixtureNow,
                revokedBy: beneficiaries[0],
                revocationReason: 'Test cleanup'
            })
            .where(db.inArray(db.permanentGrants.beneficiaryUserId, beneficiaries));
    await cleanOffers();
    await getServiceTestDb()
        .delete(db.platformSettings)
        .where(
            db.inArray(db.platformSettings.key, [
                'billing.agreementDefaults',
                'billing.paidSignupsFreeze'
            ])
        );
    await retireAgreements();
});
afterAll(closeServiceTestPool);

/** The fake provider, recording every operation asked of it. */
function recordingProvider(clock: { readonly now: () => Date }) {
    const calls: string[] = [];
    const fake = new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() });
    const provider = new Proxy(fake, {
        get(target, property) {
            const member = Reflect.get(target, property, target);
            if (typeof member !== 'function') return member;
            return (...args: unknown[]) => {
                calls.push(String(property));
                return member.apply(target, args);
            };
        }
    });
    return { provider, calls };
}

/** A MANUAL offer over venues, made while the customer holds a venue title or not. */
async function manualOffer(input: {
    readonly titled: boolean;
    readonly verticals?: readonly V[];
    readonly amountMinor?: number;
}) {
    const { userId, actor } = await people();
    customers.push(userId);
    const titleId = input.titled ? await title(userId, agreementFixtureNow) : null;
    const lines = await Promise.all((input.verticals ?? [V.VENUE]).map(lineOf));
    const amount = input.amountMinor === undefined ? {} : { amountMinor: input.amountMinor };
    const request = offerRequest({ userId, ...MANUAL, lines, ...amount });
    const { agreementId, versionId } = await offer(actor, request);
    const target = { agreementId, versionId, customerUserId: userId };
    return { userId, actor, titleId, ...target, target, ...jobFor(agreementId) };
}
type Offer = Awaited<ReturnType<typeof manualOffer>>;

const rows = async (userId: string) =>
    getServiceTestDb()
        .select()
        .from(db.subscriptions)
        .where(
            db.and(
                db.eq(db.subscriptions.userId, userId),
                db.inArray(db.subscriptions.paymentMethod, ['MANUAL', 'AGREEMENT'])
            )
        );
const installments = async (userId: string) =>
    getServiceTestDb()
        .select({ installment: db.manualPayments })
        .from(db.manualPayments)
        .innerJoin(db.subscriptions, db.eq(db.subscriptions.id, db.manualPayments.subscriptionId))
        .where(
            db.and(db.eq(db.subscriptions.userId, userId), db.eq(db.subscriptions.class, 'ACUERDO'))
        );
const payerOf = async (userId: string) => {
    const found = (await rows(userId)).filter((row) => row.class === 'ACUERDO');
    expect(found).toHaveLength(1);
    return found[0] as NonNullable<(typeof found)[number]>;
};
const issue = (o: Offer, at: Date) => {
    o.clock.set({ at });
    return issueReadyManualAgreement(o.target, o.ports);
};

const grantOver = (o: Offer, tx: db.DrizzleClient) =>
    seedPermanentGrant(tx, {
        beneficiaryUserId: o.userId,
        grantedBy: o.actor.id,
        anchors: [{ vertical: V.VENUE }]
    });

describe('a MANUAL offer made over live titles', () => {
    it('writes no family, installment or provider call while the title lasts', async () => {
        const o = await manualOffer({ titled: true });
        const { provider, calls } = recordingProvider(o.clock);
        const ports = { ...o.ports, provider };

        o.clock.set({ at: day(1) });
        expect(await issueReadyManualAgreement(o.target, ports)).toBe(false);
        o.clock.set({ at: day(2) });
        await expireAgreementOffers({ dryRun: false }, ports);

        expect(await rows(o.userId)).toEqual([]);
        expect(await installments(o.userId)).toEqual([]);
        expect((await stateOf(o.versionId))?.waitingForTitles).toBe(true);
        expect(calls).toEqual([]);

        // Released, the issuance itself asks the provider for nothing either.
        await endTitle(o.titleId ?? '');
        o.clock.set({ at: day(3) });
        await expireAgreementOffers({ dryRun: false }, ports);

        expect(await installments(o.userId)).toHaveLength(1);
        expect(calls).toEqual([]);
    });

    it('is issued once by the hourly job, with the window starting at issuance', async () => {
        const o = await manualOffer({ titled: true });
        await endTitle(o.titleId ?? '');

        o.clock.set({ at: day(30) });
        await expireAgreementOffers({ dryRun: false }, o.ports);
        o.clock.set({ at: day(31) });
        await expireAgreementOffers({ dryRun: false }, o.ports);

        const payer = await payerOf(o.userId);
        expect(payer.status).toBe('PENDING_AUTHORIZATION');
        expect(payer.authorizationWindowEndsAt).toEqual(day(37));
        expect(await installments(o.userId)).toHaveLength(1);
        const children = (await rows(o.userId)).filter((row) => row.class === 'PRINCIPAL');
        expect(children).toHaveLength(1);
    });

    it('issues one family out of two concurrent releases', async () => {
        const o = await manualOffer({ titled: true });
        await endTitle(o.titleId ?? '');
        o.clock.set({ at: day(3) });
        const held = holdTransaction((tx) =>
            db.accountClosureModel.lockAccount({ tx, userId: o.userId })
        );
        await held.ready;

        const both = Promise.all([
            issueReadyManualAgreement(o.target, o.ports),
            issueReadyManualAgreement(o.target, o.ports)
        ]);
        await waitForLockWaiters(2);
        await held.release();

        expect((await both).sort()).toEqual([false, true]);
        expect(await installments(o.userId)).toHaveLength(1);
    });

    it('issues nothing when a grant lands while the issuance waits', async () => {
        const o = await manualOffer({ titled: true });
        await endTitle(o.titleId ?? '');
        o.clock.set({ at: day(3) });
        const held = holdTransaction(async (tx) => {
            await db.accountClosureModel.lockAccount({ tx, userId: o.userId });
            await grantOver(o, tx);
        });
        await held.ready;

        const issued = issueReadyManualAgreement(o.target, o.ports);
        await waitForLockWaiters();
        await held.release();

        expect(await issued).toBe(false);
        expect(await installments(o.userId)).toEqual([]);
    });

    it('issues nothing for a banned customer', async () => {
        const o = await manualOffer({ titled: true });
        await endTitle(o.titleId ?? '');
        await getServiceTestDb()
            .update(db.users)
            .set({ banned: true })
            .where(db.eq(db.users.id, o.userId));

        expect(await issue(o, day(3))).toBe(false);
        expect(await installments(o.userId)).toEqual([]);
    });

    it('waits while a declined card attempt appears under the lock', async () => {
        const o = await manualOffer({ titled: true });
        await endTitle(o.titleId ?? '');
        vi.spyOn(db.subscriptionModel, 'findDeclinedWithProviderLinks')
            .mockResolvedValueOnce([])
            .mockResolvedValue([
                { subscription: { id: crypto.randomUUID() }, providerLink: null }
            ] as never);

        await expect(issue(o, day(3))).rejects.toMatchObject({
            reason: 'PREVIOUS_ATTEMPT_CLOSING'
        });
        expect(await installments(o.userId)).toEqual([]);
    });

    it('waits while a plan bought outside includes its tourist line (D18)', async () => {
        const o = await manualOffer({ titled: true, verticals: [V.VENUE, V.TOURIST] });
        const vip = await buyVipOutside(o.userId);
        await endTitle(o.titleId ?? '');

        expect(await issue(o, day(3))).toBe(false);
        expect(await installments(o.userId)).toEqual([]);

        await endTitle(vip.subscriptionId);
        expect(await issue(o, day(4))).toBe(true);
        expect(await installments(o.userId)).toHaveLength(1);
    });

    it('never recreates an issued installment that lapsed', async () => {
        const o = await manualOffer({ titled: true });
        await endTitle(o.titleId ?? '');
        expect(await issue(o, day(3))).toBe(true);
        await sweepWindows(o, day(11));
        expect((await payerOf(o.userId)).status).toBe('ABANDONED');

        expect(await issue(o, day(12))).toBe(false);
        expect(await installments(o.userId)).toHaveLength(1);
    });
});

/** A plan bought outside the agreement that includes Tourist VIP. */
const buyVipOutside = (userId: string) =>
    getServiceTestDb().transaction((tx) =>
        ordinary(tx, { userId, vertical: V.ACCOMMODATION, inheritsTouristVip: true })
    );

describe('the first registration of a MANUAL agreement (AC-3.7)', () => {
    async function registration(o: Offer, at: Date) {
        const payer = await payerOf(o.userId);
        const [first] = await installments(o.userId);
        const input = {
            actor: { ...o.actor, permissions: Object.values(PermissionEnum) },
            subscriptionId: payer.id,
            manualPaymentId: first?.installment.id ?? ''
        };
        const ports = {
            clock: { now: () => at },
            beforeCancelNotice: o.ports.beforeCancelNotice,
            coverageNotices: { emitCoverageChanged: async () => undefined },
            billingFacts: { emit: () => undefined },
            agreementActivation: {
                provider: o.ports.provider,
                beforeCancelNotice: o.ports.beforeCancelNotice,
                touristVipInheritance: noTouristVip
            }
        };
        return {
            register: () => registerManualPayment(input, ports),
            preview: () => previewManualPaymentRegistration(input, ports)
        };
    }

    it('refuses a tourist line a plan bought outside already includes (D18)', async () => {
        const o = await manualOffer({ titled: false, verticals: [V.TOURIST] });
        await buyVipOutside(o.userId);
        const r = await registration(o, day(1));
        const before = [await rows(o.userId), await installments(o.userId)];
        const refusal = {
            code: 'VALIDATION_ERROR',
            reason: 'AGREEMENT_TOURIST_VIP_REDUNDANT'
        };

        await expect(r.preview()).rejects.toMatchObject(refusal);
        await expect(r.register()).rejects.toMatchObject(refusal);

        expect([await rows(o.userId), await installments(o.userId)]).toEqual(before);
    });

    it('takes a MANUAL payment above the CARD cap with signups frozen (AC-12.8)', async () => {
        const o = await manualOffer({ titled: true, amountMinor: 900_000 });
        await getServiceTestDb().transaction((tx) => capAt(tx, o.actor.id, 100_000));
        await getServiceTestDb()
            .insert(db.platformSettings)
            .values({
                key: 'billing.paidSignupsFreeze',
                value: { frozen: true },
                updatedBy: o.actor.id
            });
        await endTitle(o.titleId ?? '');
        expect(await issue(o, day(3))).toBe(true);

        await (await registration(o, day(4))).register();

        expect((await payerOf(o.userId)).status).toBe('ACTIVE');
    });

    it('refuses over a grant acquired after issuance and writes nothing', async () => {
        const o = await manualOffer({ titled: false });
        await getServiceTestDb().transaction((tx) => grantOver(o, tx));
        const r = await registration(o, day(1));
        const before = [await rows(o.userId), await installments(o.userId)];
        const refusal = { reason: 'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT' };

        await expect(r.preview()).rejects.toMatchObject(refusal);
        await expect(r.register()).rejects.toMatchObject(refusal);

        expect([await rows(o.userId), await installments(o.userId)]).toEqual(before);
    });

    it('refuses while a previous agreement is still active (D34)', async () => {
        const o = await manualOffer({ titled: false });
        const previousId = crypto.randomUUID();
        await getServiceTestDb().insert(db.agreements).values({
            id: previousId,
            customerUserId: o.userId,
            tradeName: 'Previous',
            status: 'ACTIVE',
            createdBy: o.actor.id
        });
        const r = await registration(o, day(1));

        await expect(r.register()).rejects.toMatchObject({
            reason: 'AGREEMENT_PREVIOUS_NOT_ENDED'
        });
        expect((await payerOf(o.userId)).status).toBe('PENDING_AUTHORIZATION');
    });

    it('waits for a grant being written and then refuses (customer lock first)', async () => {
        const o = await manualOffer({ titled: false });
        const r = await registration(o, day(1));
        const held = holdTransaction(async (tx) => {
            await db.accountClosureModel.lockAccount({ tx, userId: o.userId });
            await grantOver(o, tx);
        });
        await held.ready;

        const outcome = r.register().then(
            () => 'REGISTERED',
            (error: { reason?: string }) => error.reason
        );
        await waitForLockWaiters();
        await held.release();

        expect(await outcome).toBe('AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT');
    });
});
