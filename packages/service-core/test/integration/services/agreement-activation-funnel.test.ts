// HOS-3559 (A2.19): the three provider sites activate an agreement through one funnel.
import * as db from '@repo/db';
import type { NoticeDelivery } from '@repo/payments';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { activateCreditedPendingAddons } from '../../../src/services/billing/addon/activate-credited-pending-addons.service.js';
import { processProviderNotice } from '../../../src/services/billing/notice/process-provider-notice.service.js';
import { createProviderNoticeMirrorDelegates } from '../../../src/services/billing/notice/provider-notice-delegates.js';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger.js';
import { activatePending } from '../../../src/services/billing/subscription/activate-pending-funnel.js';
import { activateSubscription } from '../../../src/services/billing/subscription/activate-subscription.service.js';
import { activateCreditedPendingAuthorizations } from '../../../src/services/billing/subscription/expire-authorization-windows.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { lineVerticals, statusesOf } from './support/agreement-cancel-fixtures.js';
import {
    agreementState,
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    threeLines,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const LIVE = Array.from({ length: 6 }, () => 'ACTIVE');

/** An offered agreement the customer authorized, with the three sites ready to run on it. */
async function authorizedAgreement(input: { readonly credited?: boolean } = {}) {
    const f = await linkedAgreement({
        state: 'PENDING',
        approved: true,
        promptNotices: true,
        lines: threeLines
    });
    const recording = recordingPorts(f);
    const ports = { ...recording.ports, payments: creditedPaymentsFromLedger };
    let authorized: NoticeDelivery | undefined;
    for (const candidate of f.provider.takeDeliveries().deliveries)
        if ((await f.provider.decodeNotice(candidate)).resourceKind === 'authorization')
            authorized = candidate;
    if (!authorized) throw new Error('The provider sent no authorization notice');
    const delivery = authorized;
    if (input.credited) await creditedCharge(f, recording.ports);
    recording.facts.length = 0;
    recording.coverage.length = 0;
    const original = db.findCreditedPendingAuthorizations;
    vi.spyOn(db, 'findCreditedPendingAuthorizations').mockImplementation(async (query) =>
        (await original(query)).filter((row) => row.subscription.userId === f.userId)
    );
    return {
        ...recording,
        f,
        ports,
        sites: {
            notice: () =>
                processProviderNotice(
                    { channel: 'WEBHOOKS', delivery },
                    { ...ports, delegates: createProviderNoticeMirrorDelegates(ports) }
                ),
            read: () => activateSubscription(f.payerId, ports),
            sweep: () => activateCreditedPendingAuthorizations(100, ports)
        }
    };
}

/** One activation: every row live, one mail, one fact of the payer, one event per vertical. */
async function expectOneActivation(a: Awaited<ReturnType<typeof authorizedAgreement>>) {
    expect(await statusesOf(a.f)).toEqual(LIVE);
    const state = await agreementState(a.f);
    // The receipt of an already credited charge is not a confirmation of the agreement.
    const mails = state.mails.map((mail) => mail.template);
    expect(mails.filter((template) => template !== 'billing.payment-credited')).toEqual([
        'billing.agreement-confirmed'
    ]);
    expect(state.marks).toEqual([]);
    expect(a.facts).toHaveLength(1);
    expect(a.facts[0]).toMatchObject({
        kind: 'SUBSCRIPTION_ACTIVATED',
        subscriptionId: a.f.payerId,
        subscriptionClass: 'ACUERDO',
        lineCount: 3
    });
    expect(a.coverage.map((event) => event.vertical).sort()).toEqual(lineVerticals);
}

describe('AC-5.1 each provider site activates the whole agreement', () => {
    it('the notice', async () => {
        const a = await authorizedAgreement();
        expect(await a.sites.notice()).toEqual({ ack: 'OK', outcome: 'APPLIED' });
        await expectOneActivation(a);
        expect((await agreementState(a.f)).payer.nextChargeAt).not.toBeNull();
    });

    it('the read by id', async () => {
        const a = await authorizedAgreement();
        expect(await a.sites.read()).toEqual({ activated: true, subscriptionId: a.f.payerId });
        await expectOneActivation(a);
        expect((await agreementState(a.f)).payer.nextChargeAt).not.toBeNull();
    });

    it('the sweep of paid signups still pending, which never reads the children', async () => {
        const a = await authorizedAgreement({ credited: true });
        const read = vi.spyOn(a.f.provider, 'readAuthorization');
        expect(await activateCreditedPendingAddons(100, a.ports)).toMatchObject({
            candidates: 0,
            activated: 0,
            failed: 0
        });
        expect(read).not.toHaveBeenCalled();
        expect((await agreementState(a.f)).payer.status).toBe('PENDING_AUTHORIZATION');
        expect(await a.sites.sweep()).toMatchObject({ candidates: 1, activated: 1, failed: 0 });
        await expectOneActivation(a);
    });

    it('the sweep does not ask the provider about an agreement nobody paid', async () => {
        const a = await authorizedAgreement();
        expect(await a.sites.sweep()).toMatchObject({ candidates: 0, activated: 0 });
        expect((await agreementState(a.f)).payer.status).toBe('PENDING_AUTHORIZATION');
    });
});

describe('AC-5.7 repeated, out of order and at once', () => {
    it.each([
        ['notice', 'read', 'sweep'],
        ['sweep', 'notice', 'read'],
        ['read', 'sweep', 'notice']
    ] as const)('%s, then %s, then %s, twice: one activation', async (...order) => {
        const a = await authorizedAgreement({ credited: true });
        for (const site of [...order, ...order]) await a.sites[site]();
        await expectOneActivation(a);
    });

    it('three sites wait on the same agreement over their own connections: one wins', async () => {
        // Arrange: a third session holds the agreement until the three of them queue for it.
        const a = await authorizedAgreement({ credited: true });
        let racing: Promise<unknown[]> | undefined;

        // Act
        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .select()
                .from(db.agreements)
                .where(db.eq(db.agreements.id, a.f.agreementId))
                .for('update');
            racing = Promise.all([a.sites.notice(), a.sites.read(), a.sites.sweep()]);
            await waitForLockWaiters(3);
        });
        const [notice, read, sweep] = (await racing) as [
            Awaited<ReturnType<typeof a.sites.notice>>,
            Awaited<ReturnType<typeof a.sites.read>>,
            Awaited<ReturnType<typeof a.sites.sweep>>
        ];

        // Assert
        await expectOneActivation(a);
        const wins = [notice.outcome === 'APPLIED', read.activated, sweep.activated === 1];
        expect(wins.filter(Boolean)).toHaveLength(1);
        // The losers are answered, never retried for ever nor counted as failures.
        expect(notice.ack).toBe('OK');
        expect(sweep.failed).toBe(0);
    });

    it('the notice of an attempt that closed meanwhile is acknowledged and writes nothing', async () => {
        // Arrange: the notice read a pending payer; the attempt closes before it gets the locks.
        const a = await authorizedAgreement();
        let notifying: ReturnType<typeof a.sites.notice> | undefined;
        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .select()
                .from(db.agreements)
                .where(db.eq(db.agreements.id, a.f.agreementId))
                .for('update');
            notifying = a.sites.notice();
            await waitForLockWaiters();
            await tx
                .update(db.subscriptions)
                .set({ status: 'ABANDONED' })
                .where(db.inArray(db.subscriptions.id, [a.f.payerId, ...a.f.childIds]));
        });

        // Assert
        expect(await notifying).toEqual({ ack: 'OK', outcome: 'NOOP' });
        const state = await agreementState(a.f);
        expect([state.payer.status, ...state.children.map((child) => child.status)]).toEqual(
            Array.from({ length: 4 }, () => 'ABANDONED')
        );
        expect(state.mails).toEqual([]);
        expect(a.facts).toEqual([]);
        expect(a.coverage).toEqual([]);
    });
});

describe('what the funnel refuses', () => {
    it('a child is never activated without its payer', async () => {
        const a = await authorizedAgreement();
        await expect(
            activatePending(
                { subscriptionId: a.f.childIds[0] ?? '', now: a.f.clock.now() },
                a.ports
            )
        ).rejects.toMatchObject({ reason: 'AGREEMENT_CHILD_ACT_ON_PAYER' });
        expect((await agreementState(a.f)).children.map((child) => child.status)).toEqual(
            Array.from({ length: 3 }, () => 'PENDING_AUTHORIZATION')
        );
    });

    it('a row that does not exist is not an activation, and may be retried', async () => {
        const a = await authorizedAgreement();
        expect(
            await activatePending(
                { subscriptionId: crypto.randomUUID(), now: a.f.clock.now() },
                a.ports
            )
        ).toEqual({ activated: false, terminal: false, touristVipCancelled: 0 });
    });
});
