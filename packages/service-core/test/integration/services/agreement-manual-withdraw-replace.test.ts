/**
 * HOS-3410 (A4b.22: AC-12.11, AC-12.32, AC-12.41, AC-8.4, AC-8.6 branch 0): staff withdraws or
 * replaces a MANUAL offer, and changes the payment method of a pending one.
 */
import * as db from '@repo/db';
import {
    type AgreementVersionTerms,
    type BillingDeadlineValues,
    VerticalEnum as V
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readAgreementPublicationBlock } from '../../../src/services/billing/agreement/agreement-publication-policy.js';
import { publishAgreementVersion } from '../../../src/services/billing/agreement/publish-agreement-version.service.js';
import { withdrawAgreement } from '../../../src/services/billing/agreement/withdraw-agreement.service.js';
import { expireAuthorizationWindows } from '../../../src/services/billing/subscription/expire-authorization-windows.service.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { decisionsOf, staffActor } from './support/agreement-cancel-fixtures.js';
import {
    agreementClock,
    linkedAgreement,
    recordingPorts,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';
import { hoursFromNow, seedCreateKey } from './support/agreement-link-fixtures.js';
import { offerRequest, seedPrivatePlanVersion } from './support/agreement-offer-fixtures.js';
import {
    cleanOffers,
    lineOf,
    offer,
    people,
    untouchedProvider
} from './support/agreement-offer-harness.js';
import { agreementRow, termsOf, versionsOf } from './support/agreement-publish-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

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
        .insert(db.billingDeadlineVersions)
        .values({ version: 1, values: deadlines })
        .onConflictDoNothing();
});
afterEach(async () => {
    await cleanOffers();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const MANUAL = { paymentMethod: 'MANUAL', graceDays: null } as const;
const CARD = { paymentMethod: 'CARD', graceDays: 7 } as const;
const DAY_MS = 86_400_000;

/** Everything of the customer: subscriptions by class and status, and installments. */
async function rowsOf(userId: string) {
    const tx = getServiceTestDb();
    const subscriptions = await tx
        .select()
        .from(db.subscriptions)
        .where(db.eq(db.subscriptions.userId, userId))
        .orderBy(db.asc(db.subscriptions.id));
    const installments = await tx
        .select({ installment: db.manualPayments })
        .from(db.manualPayments)
        .innerJoin(db.subscriptions, db.eq(db.subscriptions.id, db.manualPayments.subscriptionId))
        .where(db.eq(db.subscriptions.userId, userId))
        .orderBy(db.asc(db.manualPayments.id));
    return {
        subscriptions,
        installments: installments.map(({ installment }) => installment)
    };
}
/** `status` of the rows of one payer and its children. */
const statusesUnder = async (userId: string, versionId: string) => {
    const { subscriptions } = await rowsOf(userId);
    const payer = subscriptions.find((row) => row.agreementVersionId === versionId);
    return subscriptions
        .filter((row) => row.id === payer?.id || row.payerSubscriptionId === payer?.id)
        .map((row) => row.status);
};
const statuses = async (agreementId: string) =>
    (await versionsOf(agreementId)).map((v) => v.status);
const PENDING = Array.from({ length: 3 }, () => 'PENDING_AUTHORIZATION');
const ABANDONED = Array.from({ length: 3 }, () => 'ABANDONED');
const block = (userId: string) =>
    readAgreementPublicationBlock({ tx: getServiceTestDb(), userId, now: agreementFixtureNow });

/** A provider that records every capability anything asks of it. */
function countingProvider() {
    const calls: string[] = [];
    const provider = new Proxy(untouchedProvider, {
        get: (_target, property) => () => {
            calls.push(String(property));
            throw new Error(`Unexpected provider call: ${String(property)}`);
        }
    });
    return { calls, provider };
}

/** A real MANUAL offer over two lines, with its payer, children and first installment. */
async function manualOffer() {
    const { userId, actor } = await people();
    const lines = [await lineOf(V.PARTNER), await lineOf(V.VENUE)];
    const offered = await offer(actor, offerRequest({ userId, lines, ...MANUAL }));
    const { calls, provider } = countingProvider();
    const clock = agreementClock();
    const ports = {
        provider,
        clock,
        beforeCancelNotice: { beforeCancel: vi.fn(async () => 'SENT' as const) }
    };
    return {
        ...offered,
        userId,
        actor,
        calls,
        clock,
        ports,
        publish: async (changes: Partial<AgreementVersionTerms> = {}) =>
            publishAgreementVersion(
                {
                    actor,
                    agreementId: offered.agreementId,
                    terms: await termsOf(offered.versionId, changes)
                },
                ports
            )
    };
}

describe('AC-12.32 withdrawing a MANUAL offer', () => {
    it('abandons payer and children and closes the installment without the provider', async () => {
        const o = await manualOffer();

        await withdrawAgreement({ actor: o.actor, agreementId: o.agreementId }, o.ports);

        expect(await statusesUnder(o.userId, o.versionId)).toEqual(ABANDONED);
        const { installments, subscriptions } = await rowsOf(o.userId);
        expect(installments.map((row) => row.status)).toEqual(['DECLARED_UNPAID']);
        expect(await statuses(o.agreementId)).toEqual(['WITHDRAWN']);
        expect((await agreementRow(o.agreementId))?.status).toBe('WITHDRAWN');
        const payer = subscriptions.find((row) => row.class === 'ACUERDO');
        expect(await decisionsOf({ payerId: payer?.id ?? '', reason: 'S40' })).toEqual([]);
        expect(o.calls).toEqual([]);
    });

    it('is refused on the own agreement', async () => {
        const o = await manualOffer();
        const own = { ...o.actor, id: o.userId };

        await expect(
            withdrawAgreement({ actor: own, agreementId: o.agreementId }, o.ports)
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
        expect(await statusesUnder(o.userId, o.versionId)).toEqual(PENDING);
    });
});

describe('AC-8.4, AC-12.11 replacing MANUAL with MANUAL', () => {
    it.each([
        ['with a live payer', false],
        ['after the window to pay ran out', true]
    ])('issues a new payer, children and installment %s', async (_name, expired) => {
        const o = await manualOffer();
        const before = (await rowsOf(o.userId)).subscriptions.find((r) => r.class === 'ACUERDO');
        if (expired) {
            const original = db.subscriptionModel.findExpiredAuthorizationWindows.bind(
                db.subscriptionModel
            );
            vi.spyOn(db.subscriptionModel, 'findExpiredAuthorizationWindows').mockImplementation(
                async (query) =>
                    (await original({ ...query, limit: 10_000 })).filter(
                        (row) => row.subscription.userId === o.userId
                    )
            );
            o.clock.set({
                at: new Date((before?.authorizationWindowEndsAt?.getTime() ?? 0) + 1)
            });
            const swept = await expireAuthorizationWindows(100, {
                ...o.ports,
                touristVipInheritance: { inherits: async () => false }
            });
            expect(swept).toMatchObject({ abandoned: 1 });
            vi.restoreAllMocks();
        } else o.clock.advance({ ms: DAY_MS });

        const result = await o.publish();

        expect(await statuses(o.agreementId)).toEqual(['WITHDRAWN', 'OFFERED']);
        expect(await statusesUnder(o.userId, o.versionId)).toEqual(ABANDONED);
        expect(await statusesUnder(o.userId, result.versionId)).toEqual(PENDING);
        const { installments, subscriptions } = await rowsOf(o.userId);
        expect(installments.map((row) => row.status).sort()).toEqual([
            'AWAITING',
            'DECLARED_UNPAID'
        ]);
        const payer = subscriptions.find((row) => row.agreementVersionId === result.versionId);
        expect(payer?.authorizationWindowEndsAt).toEqual(
            new Date(o.clock.now().getTime() + 7 * DAY_MS)
        );
        expect(await block(o.userId)).toBe('AGREEMENT_RESPONSE_REQUIRED');
        expect(o.calls).toEqual([]);
    });

    it('leaves no residue when the new payer cannot be issued', async () => {
        const o = await manualOffer();
        const before = await rowsOf(o.userId);
        vi.spyOn(db.manualPaymentModel, 'insertAwaitingInstallment').mockRejectedValue(
            new Error('installment insert failed')
        );

        await expect(o.publish()).rejects.toThrow();

        expect(await rowsOf(o.userId)).toEqual(before);
        expect(await statuses(o.agreementId)).toEqual(['OFFERED']);
    });

    it('waits for a declined card attempt that appeared under the lock', async () => {
        const o = await manualOffer();
        const before = await rowsOf(o.userId);
        vi.spyOn(db.subscriptionModel, 'findDeclinedWithProviderLinks')
            .mockResolvedValueOnce([])
            .mockResolvedValue([
                { subscription: { id: crypto.randomUUID() }, providerLink: null }
            ] as never);

        await expect(o.publish()).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_CLOSING' });
        expect(await rowsOf(o.userId)).toEqual(before);
    });

    it('is refused while another agreement of the customer has not ended (D34)', async () => {
        const o = await manualOffer();
        await getServiceTestDb().transaction((tx) =>
            seedAgreement({
                tx,
                userId: o.userId,
                state: 'CANCEL_SCHEDULED',
                lines: [{ vertical: 'experience' }]
            })
        );

        await expect(o.publish()).rejects.toMatchObject({
            reason: 'AGREEMENT_PREVIOUS_NOT_ENDED'
        });
        expect(await statuses(o.agreementId)).toEqual(['OFFERED']);
    });
});

describe('AC-12.41 MANUAL to CARD', () => {
    it('closes the MANUAL payer before offering by card, with no provider call', async () => {
        const o = await manualOffer();

        const result = await o.publish(CARD);

        expect(await statuses(o.agreementId)).toEqual(['WITHDRAWN', 'OFFERED']);
        expect(await statusesUnder(o.userId, o.versionId)).toEqual(ABANDONED);
        expect(await statusesUnder(o.userId, result.versionId)).toEqual([]);
        expect((await rowsOf(o.userId)).installments.map((row) => row.status)).toEqual([
            'DECLARED_UNPAID'
        ]);
        expect(o.calls).toEqual([]);
    });
});

const APPLIED = { authorizationId: 'pre-x', applied: true, checkoutUrl: 'https://x.test/' };
const REFUSED = { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED', refusal: 'NOT_CREATED' };

/** A pending CARD offer whose payer holds one creation key, and its MANUAL replacement. */
async function cardOffer(input: { readonly result?: unknown; readonly linked?: boolean } = {}) {
    const { result = APPLIED, linked = true } = input;
    const f = await linkedAgreement({
        state: 'PENDING',
        amountMinor: 900_000,
        lines: [{ vertical: 'partner' }, { vertical: 'venue' }],
        approved: false
    });
    f.provider.restoreLie({ lie: 'M1' });
    if (!linked)
        await getServiceTestDb()
            .delete(db.providerLinks)
            .where(db.eq(db.providerLinks.subscriptionId, f.payerId));
    await seedCreateKey({ payerId: f.payerId, result, createdAt: hoursFromNow(-1) });
    const actor = await staffActor();
    const { ports } = recordingPorts({
        ...f,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
    });
    const lines: AgreementVersionTerms['lines'] = [];
    for (const vertical of [V.PARTNER, V.VENUE])
        lines.push({
            vertical,
            planVersionId: await seedPrivatePlanVersion(getServiceTestDb(), { vertical })
        });
    const terms = await termsOf(f.versionId, { ...MANUAL, lines });
    return {
        f,
        publish: () => publishAgreementVersion({ actor, agreementId: f.agreementId, terms }, ports),
        cancel: vi.spyOn(f.provider, 'cancel')
    };
}

describe('AC-12.41 CARD to MANUAL, by each branch of AC-8.6', () => {
    it.each([
        ['branch 2: a definitive refusal', { result: REFUSED, linked: false }, 0],
        ['branch 3: a pending preapproval', {}, 1]
    ] as const)('closes the card payer first (%s)', async (_name, input, cancels) => {
        const o = await cardOffer(input);

        const result = await o.publish();

        expect(await statuses(o.f.agreementId)).toEqual(['WITHDRAWN', 'OFFERED']);
        expect(await statusesUnder(o.f.userId, o.f.versionId)).toEqual(ABANDONED);
        expect(await statusesUnder(o.f.userId, result.versionId)).toEqual(PENDING);
        expect((await rowsOf(o.f.userId)).installments.map((row) => row.status)).toEqual([
            'AWAITING'
        ]);
        expect(o.cancel).toHaveBeenCalledTimes(cancels);
    });

    it.each([
        ['branch 1: an unfinished creation', { result: null, linked: false }],
        ['branch 4: an accepted creation with no link', { linked: false }]
    ] as const)('writes nothing (%s)', async (_name, input) => {
        const o = await cardOffer(input);
        const before = await rowsOf(o.f.userId);

        await expect(o.publish()).rejects.toMatchObject({
            reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS'
        });
        expect(await rowsOf(o.f.userId)).toEqual(before);
        expect(await statuses(o.f.agreementId)).toEqual(['OFFERED']);
    });

    it('writes nothing when the customer already authorized (branch 3)', async () => {
        const o = await cardOffer();
        await o.f.provider.approve({ authorizationId: o.f.authorizationId });
        const before = await rowsOf(o.f.userId);

        await expect(o.publish()).rejects.toMatchObject({
            reason: 'AGREEMENT_PAYER_AUTHORIZING'
        });
        expect(await rowsOf(o.f.userId)).toEqual(before);
        expect(o.cancel).not.toHaveBeenCalled();
    });
});
