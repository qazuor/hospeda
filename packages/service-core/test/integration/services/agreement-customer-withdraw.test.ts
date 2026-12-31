/** HOS-4546 (A8.10: AC-19.7 to AC-19.9): the owner continues without their unanswered agreement. */
import * as db from '@repo/db';
import type { AgreementVersionTerms, VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer.js';
import { readAgreementPublicationBlock } from '../../../src/services/billing/agreement/agreement-publication-policy.js';
import { continueWithoutAgreement } from '../../../src/services/billing/agreement/continue-without-agreement.service.js';
import { lockCustomerRow } from '../../../src/services/billing/agreement/lock-customer-row.js';
import { publishAgreementVersion } from '../../../src/services/billing/agreement/publish-agreement-version.service.js';
import { agreementFixtureNow, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { decisionsOf, staffActor, statusesOf } from './support/agreement-cancel-fixtures.js';
import {
    agreementClock,
    holdTransaction,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import {
    hoursFromNow,
    linkRow,
    seedCreateKey,
    seedLink
} from './support/agreement-link-fixtures.js';
import { seedPrivatePlanVersion } from './support/agreement-offer-fixtures.js';
import { termsOf } from './support/agreement-publish-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const PENDING = [...Array.from({ length: 3 }, () => 'PENDING_AUTHORIZATION'), 'OFFERED', 'OFFERED'];
const WITHDRAWN = [...Array.from({ length: 3 }, () => 'ABANDONED'), 'WITHDRAWN', 'WITHDRAWN'];
const LINES = [{ vertical: 'venue' as const }, { vertical: 'partner' as const }];
const APPLIED = {
    authorizationId: 'pre-x',
    applied: true,
    checkoutUrl: 'https://mp.example.test/'
};

const actorOf = (userId: string) => ({ userId, impersonated: false });
const recipientsOf = (userId: string) => async () => [
    { userId, email: `${userId}@example.test`, locale: 'es' as const }
];

/** A CARD offer at the checkout: a pending payer with its creation key and preapproval. */
async function cardOffer(input: { keyResult?: unknown; delivered?: boolean } = {}) {
    const f = await linkedAgreement({ state: 'PENDING', lines: LINES, approved: false });
    await seedCreateKey({
        payerId: f.payerId,
        result: 'keyResult' in input ? input.keyResult : APPLIED,
        createdAt: hoursFromNow(-1)
    });
    const recording = recordingPorts({
        ...f,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: input.delivered ?? true })
    });
    const ports = { ...recording.ports, recipients: recipientsOf(f.userId) };
    const request = {
        versionId: f.versionId,
        requestId: crypto.randomUUID(),
        confirmed: true
    };
    return {
        f,
        ports,
        request,
        press: (over: Partial<Parameters<typeof continueWithoutAgreement>[0]> = {}) =>
            continueWithoutAgreement(
                { agreementId: f.agreementId, actor: actorOf(f.userId), request, ...over },
                ports
            ),
        read: vi.spyOn(f.provider, 'readAuthorization'),
        cancel: vi.spyOn(f.provider, 'cancel')
    };
}

const noticesOf = (userId: string) =>
    getServiceTestDb()
        .select()
        .from(db.emailOutbox)
        .where(
            db.and(
                db.eq(db.emailOutbox.recipientUserId, userId),
                db.eq(db.emailOutbox.template, 'billing.agreement-customer-withdrew')
            )
        );

const stateOf = async (versionId: string) =>
    (
        await getServiceTestDb()
            .select()
            .from(db.agreementResponseStates)
            .where(db.eq(db.agreementResponseStates.agreementVersionId, versionId))
    )[0];

const agreementOf = async (agreementId: string) =>
    (
        await getServiceTestDb()
            .select()
            .from(db.agreements)
            .where(db.eq(db.agreements.id, agreementId))
    )[0];

const blockOf = (userId: string) =>
    readAgreementPublicationBlock({ tx: getServiceTestDb(), userId, now: agreementFixtureNow });

const payment = (subscriptionId: string, status: 'PENDING' | 'SUCCEEDED' | 'FAILED') => ({
    subscriptionId,
    amount: 1500,
    currency: 'ARS',
    status,
    provider: 'MERCADO_PAGO',
    providerFactId: crypto.randomUUID(),
    factAt: new Date()
});

async function expectUntouched(o: Awaited<ReturnType<typeof cardOffer>>) {
    expect(await statusesOf(o.f)).toEqual(PENDING);
    expect(await noticesOf(o.f.userId)).toEqual([]);
    expect(await stateOf(o.f.versionId)).toBeUndefined();
    expect(o.cancel).not.toHaveBeenCalled();
}

describe('AC-19.7 the owner closes a CARD offer at the checkout', () => {
    it('withdraws with the customer reason, cancels, notifies once and replays safely', async () => {
        const o = await cardOffer();
        const { id: linkId } = await seedLink({
            versionId: o.f.versionId,
            customerUserId: o.f.userId
        });

        expect(await o.press()).toEqual({ status: 'WITHDRAWN' });

        expect(await statusesOf(o.f)).toEqual(WITHDRAWN);
        expect((await agreementOf(o.f.agreementId))?.endReason).toBe(
            'CUSTOMER_CONTINUED_WITHOUT_AGREEMENT'
        );
        expect((await linkRow(linkId))?.revokedAt).not.toBeNull();
        const [decision] = await decisionsOf({ payerId: o.f.payerId, reason: 'S40' });
        expect(decision?.actorType).toBe('owner');
        const state = await stateOf(o.f.versionId);
        expect(state?.exitKind).toBe('CUSTOMER');
        expect(state?.exitRequestId).toBe(o.request.requestId);
        expect(state?.exitPayerId).toBe(o.f.payerId);
        expect(state?.exitCompletedAt).not.toBeNull();
        expect(await blockOf(o.f.userId)).toBeNull();

        // Another press, even with a new request id, writes and notifies nothing more.
        expect(
            await o.press({ request: { ...o.request, requestId: crypto.randomUUID() } })
        ).toEqual({ status: 'WITHDRAWN' });
        expect(await noticesOf(o.f.userId)).toHaveLength(1);
        expect((await stateOf(o.f.versionId))?.exitRequestId).toBe(o.request.requestId);
    });

    it('answers two simultaneous confirmations with one withdrawal and one notice', async () => {
        const o = await cardOffer();

        const answers = await Promise.all([o.press(), o.press()]);

        expect(answers).toEqual([{ status: 'WITHDRAWN' }, { status: 'WITHDRAWN' }]);
        expect(await noticesOf(o.f.userId)).toHaveLength(1);
        expect(await decisionsOf({ payerId: o.f.payerId, reason: 'S40' })).toHaveLength(1);
    });

    it('closes an offer whose customer never reached the checkout', async () => {
        const f = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, state: 'PENDING' })
        );
        for (const id of [...f.childIds, f.payerId])
            await getServiceTestDb().delete(db.subscriptions).where(db.eq(db.subscriptions.id, id));
        const provider = (await cardOffer()).f.provider;
        const read = vi.spyOn(provider, 'readAuthorization');

        const answer = await continueWithoutAgreement(
            {
                agreementId: f.agreementId,
                actor: actorOf(f.userId),
                request: { versionId: f.versionId, requestId: crypto.randomUUID(), confirmed: true }
            },
            {
                ...recordingPorts({ provider, clock: agreementClock() }).ports,
                recipients: recipientsOf(f.userId)
            }
        );

        expect(answer).toEqual({ status: 'WITHDRAWN' });
        expect((await agreementOf(f.agreementId))?.status).toBe('WITHDRAWN');
        expect(read).not.toHaveBeenCalled();
    });

    it('closes a MANUAL offer and its open installment without the provider', async () => {
        const f = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, state: 'PENDING', paymentMethod: 'MANUAL' })
        );
        const { provider } = (await cardOffer()).f;
        const read = vi.spyOn(provider, 'readAuthorization');
        const cancel = vi.spyOn(provider, 'cancel');
        const ports = {
            ...recordingPorts({ provider, clock: agreementClock() }).ports,
            recipients: recipientsOf(f.userId)
        };

        const answer = await continueWithoutAgreement(
            {
                agreementId: f.agreementId,
                actor: actorOf(f.userId),
                request: { versionId: f.versionId, requestId: crypto.randomUUID(), confirmed: true }
            },
            ports
        );

        expect(answer).toEqual({ status: 'WITHDRAWN' });
        const rows = await getServiceTestDb()
            .select()
            .from(db.subscriptions)
            .where(db.eq(db.subscriptions.userId, f.userId));
        expect(rows.every((row) => row.status === 'ABANDONED')).toBe(true);
        expect(read).not.toHaveBeenCalled();
        expect(cancel).not.toHaveBeenCalled();
        expect(await noticesOf(f.userId)).toHaveLength(1);
    });
});

describe('AC-19.8 nothing that may still charge is reported closed', () => {
    it('keeps the exit CLOSING and blocked until a retry confirms the cancellation', async () => {
        const o = await cardOffer();
        o.cancel.mockRejectedValue(new Error('timeout'));

        expect(await o.press()).toEqual({ status: 'CLOSING' });

        expect(await statusesOf(o.f)).toEqual(WITHDRAWN);
        expect((await stateOf(o.f.versionId))?.exitCompletedAt).toBeNull();
        expect(await blockOf(o.f.userId)).toBe('AGREEMENT_RESPONSE_CLOSING');
        expect(await o.press()).toEqual({ status: 'CLOSING' });

        o.cancel.mockRestore();
        expect(await o.press()).toEqual({ status: 'WITHDRAWN' });
        expect(await blockOf(o.f.userId)).toBeNull();
        expect((await stateOf(o.f.versionId))?.exitCompletedAt).not.toBeNull();
        expect(await noticesOf(o.f.userId)).toHaveLength(1);
        expect(
            (await o.f.provider.readAuthorization({ authorizationId: o.f.authorizationId }))
                .snapshot.status
        ).toBe('cancelled');
    });

    it('stays blocked while the preapproval of a replaced version may still charge', async () => {
        const o = await cardOffer();
        o.cancel.mockRejectedValue(new Error('timeout'));
        const db2 = getServiceTestDb();
        const lines: AgreementVersionTerms['lines'] = [];
        // In the order the stored terms read back.
        for (const vertical of ['partner', 'venue'] as const)
            lines.push({
                vertical: vertical as VerticalEnum,
                planVersionId: await seedPrivatePlanVersion(db2, { vertical })
            });
        const terms = await termsOf(o.f.versionId, { amountMinor: 900_000, lines });
        const replaced = await publishAgreementVersion(
            { actor: await staffActor(), agreementId: o.f.agreementId, terms },
            o.ports
        );

        expect(await o.press({ request: { ...o.request, versionId: replaced.versionId } })).toEqual(
            { status: 'CLOSING' }
        );

        expect(await blockOf(o.f.userId)).toBe('AGREEMENT_RESPONSE_CLOSING');
        o.cancel.mockRestore();
        expect(await o.press({ request: { ...o.request, versionId: replaced.versionId } })).toEqual(
            { status: 'WITHDRAWN' }
        );
        expect(await blockOf(o.f.userId)).toBeNull();
    });

    it('opens publication when the billing retry confirms the cancellation', async () => {
        const o = await cardOffer();
        o.cancel.mockRejectedValue(new Error('timeout'));
        await o.press();

        await getServiceTestDb()
            .update(db.providerLinks)
            .set({ cancelledSeenAt: new Date() })
            .where(db.eq(db.providerLinks.subscriptionId, o.f.payerId));

        expect(await blockOf(o.f.userId)).toBeNull();
    });

    it('stays CLOSING while the before-cancel notice has not been sent', async () => {
        const o = await cardOffer({ delivered: false });

        expect(await o.press()).toEqual({ status: 'CLOSING' });
        expect(o.cancel).not.toHaveBeenCalled();
        expect(await blockOf(o.f.userId)).toBe('AGREEMENT_RESPONSE_CLOSING');
    });

    it('refuses while the creation is still in flight', async () => {
        const o = await cardOffer({ keyResult: null });
        await getServiceTestDb()
            .update(db.idempotencyKeys)
            .set({ completedAt: null })
            .where(db.eq(db.idempotencyKeys.subjectId, o.f.payerId));

        await expect(o.press()).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        await expectUntouched(o);
    });

    it('answers 503 and writes nothing when the provider cannot be read', async () => {
        const o = await cardOffer();
        o.read.mockRejectedValue(new Error('provider down'));

        await expect(o.press()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
        await expectUntouched(o);
    });

    it('refuses a preapproval the customer already approved', async () => {
        const o = await cardOffer();
        await o.f.provider.approve({ authorizationId: o.f.authorizationId });

        await expect(o.press()).rejects.toMatchObject({ reason: 'AGREEMENT_PAYER_AUTHORIZING' });
        await expectUntouched(o);
    });

    it.each([
        'PENDING',
        'SUCCEEDED'
    ] as const)('refuses while a %s payment of the payer is held', async (status) => {
        const o = await cardOffer();
        await getServiceTestDb().insert(db.payments).values(payment(o.f.payerId, status));

        await expect(o.press()).rejects.toMatchObject({
            reason: 'AGREEMENT_PAYMENT_UNRESOLVED'
        });
        await expectUntouched(o);
    });

    it('closes past a rejected payment, which the billing rules already settled', async () => {
        const o = await cardOffer();
        await getServiceTestDb().insert(db.payments).values(payment(o.f.payerId, 'FAILED'));

        expect(await o.press()).toEqual({ status: 'WITHDRAWN' });
    });

    it('lets a concurrent activation win and closes no active coverage', async () => {
        const o = await cardOffer();
        const real = o.f.provider.readAuthorization.bind(o.f.provider);
        o.read.mockImplementationOnce(async (input) => {
            const answer = await real(input);
            await activateAgreementPayer(
                { subscriptionId: o.f.payerId, now: o.f.clock.now() },
                o.ports
            );
            return answer;
        });

        await expect(o.press()).rejects.toBeTruthy();

        expect((await agreementOf(o.f.agreementId))?.status).toBe('ACTIVE');
        expect(await noticesOf(o.f.userId)).toEqual([]);
        expect(o.cancel).not.toHaveBeenCalled();
    });

    it('waits for the customer lock that publication and offers hold', async () => {
        const o = await cardOffer();
        const held = holdTransaction((tx) => lockCustomerRow({ tx, userId: o.f.userId }));
        await held.ready;
        const pressing = o.press();
        try {
            await waitForLockWaiters();
            expect(await statusesOf(o.f)).toEqual(PENDING);
        } finally {
            await held.release();
        }
        expect(await pressing).toEqual({ status: 'WITHDRAWN' });
    });

    it('sees a payment committed while it waited for the payer row', async () => {
        const o = await cardOffer();
        const held = holdTransaction(async (tx) => {
            await tx
                .select()
                .from(db.subscriptions)
                .where(db.eq(db.subscriptions.id, o.f.payerId))
                .for('update');
            await tx.insert(db.payments).values(payment(o.f.payerId, 'PENDING'));
        });
        await held.ready;
        const pressing = o.press().catch((error: unknown) => error);
        try {
            await waitForLockWaiters();
        } finally {
            await held.release();
        }
        expect(await pressing).toMatchObject({ reason: 'AGREEMENT_PAYMENT_UNRESOLVED' });
        await expectUntouched(o);
    });
});

describe('AC-19.9 only the owner, on the version they see', () => {
    it('refuses a foreign id, impersonation, a stale version and a missing confirmation', async () => {
        const o = await cardOffer();

        await expect(o.press({ actor: actorOf(crypto.randomUUID()) })).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
        await expect(
            o.press({ actor: { userId: o.f.userId, impersonated: true } })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(
            o.press({ request: { ...o.request, versionId: crypto.randomUUID() } })
        ).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
        await expect(
            o.press({ request: { ...o.request, confirmed: false } })
        ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
        await expectUntouched(o);
        expect(o.read).not.toHaveBeenCalled();
    });
});
