// HOS-3554 (A2.20): the provider authorizes an agreement that is no longer offered (AC-5.5).
import * as db from '@repo/db';
import type { NoticeDelivery } from '@repo/payments';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer.js';
import { processProviderNotice } from '../../../src/services/billing/notice/process-provider-notice.service.js';
import { createProviderNoticeMirrorDelegates } from '../../../src/services/billing/notice/provider-notice-delegates.js';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger.js';
import { runOurCancellationRetry } from '../../../src/services/billing/reconciliation/sweep/our-cancellation-retry.js';
import { activateSubscription } from '../../../src/services/billing/subscription/activate-subscription.service.js';
import { activateCreditedPendingAuthorizations } from '../../../src/services/billing/subscription/expire-authorization-windows.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    decisionsOf,
    mailAgreement,
    mailsOf,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import {
    agreementState,
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    threeLines,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

type Closed = 'version' | 'agreement';
const four = (status: string) => Array.from({ length: 4 }, () => status);

/** Staff withdraws the offer after the customer opened the checkout. */
async function withdraw(
    f: {
        readonly versionId: string;
        readonly agreementId: string;
        readonly clock: { now(): Date };
    },
    what: Closed
) {
    const now = f.clock.now();
    if (what === 'version')
        await getServiceTestDb()
            .update(db.agreementVersions)
            .set({ status: 'WITHDRAWN', closedAt: now })
            .where(db.eq(db.agreementVersions.id, f.versionId));
    else
        await getServiceTestDb()
            .update(db.agreements)
            .set({ status: 'WITHDRAWN', endedAt: now, endReason: 'WITHDRAWN' })
            .where(db.eq(db.agreements.id, f.agreementId));
}
const rejectedStatuses = (closed: Closed) => [
    ...four('ABANDONED'),
    closed === 'version' ? 'WITHDRAWN' : 'OFFERED',
    closed === 'agreement' ? 'WITHDRAWN' : 'OFFERED'
];

/** A payer the customer authorized, with the three provider sites ready to run on it. */
async function authorizedAgreement(
    input: { readonly charges?: number; readonly delivered?: boolean } = {}
) {
    const f = await linkedAgreement({
        state: 'PENDING',
        approved: true,
        promptNotices: true,
        lines: threeLines
    });
    const recording = recordingPorts({
        ...f,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: input.delivered ?? true })
    });
    const ports = { ...recording.ports, payments: creditedPaymentsFromLedger };
    let authorized: NoticeDelivery | undefined;
    for (const candidate of f.provider.takeDeliveries().deliveries)
        if ((await f.provider.decodeNotice(candidate)).resourceKind === 'authorization')
            authorized = candidate;
    if (!authorized) throw new Error('The provider sent no authorization notice');
    const delivery = authorized;
    for (let charge = 0; charge < (input.charges ?? 0); charge++) {
        await creditedCharge(f, recording.ports);
        f.clock.advance({ ms: 1000 });
    }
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
        cancel: vi.spyOn(f.provider, 'cancel'),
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

const hungPaymentsOf = (markId: string) =>
    getServiceTestDb()
        .select()
        .from(db.reconciliationMarkPayments)
        .where(db.eq(db.reconciliationMarkPayments.markId, markId));
const paymentsOf = (payerId: string) =>
    getServiceTestDb().select().from(db.payments).where(db.eq(db.payments.subscriptionId, payerId));
const providerStatus = async (f: Awaited<ReturnType<typeof linkedAgreement>>) =>
    (await f.provider.readAuthorization({ authorizationId: f.authorizationId })).snapshot.status;

/** Abandoned, marked on the payer, decided and cancelled; nothing live was ever published. */
async function expectRejected(
    a: Awaited<ReturnType<typeof authorizedAgreement>>,
    closed: Closed,
    credited: number
) {
    expect(await statusesOf(a.f)).toEqual(rejectedStatuses(closed));
    const state = await agreementState(a.f);
    expect(state.marks).toHaveLength(1);
    expect(state.marks[0]).toMatchObject({
        reason: 'ACTIVACION_SOBRE_VERSION_CERRADA',
        subscriptionId: a.f.payerId,
        liftedAt: null
    });
    const paid = await paymentsOf(a.f.payerId);
    expect(paid).toHaveLength(credited);
    // Every credited payment hangs on the mark, and stays credited until staff refunds it.
    expect(paid.every((payment) => payment.status === 'SUCCEEDED')).toBe(true);
    const hung = await hungPaymentsOf(state.marks[0]?.id ?? '');
    expect(hung.map((row) => row.paymentId).sort()).toEqual(paid.map((row) => row.id).sort());
    expect(await decisionsOf({ payerId: a.f.payerId, reason: 'S40' })).toHaveLength(1);
    expect(a.cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: a.f.authorizationId });
    expect(await providerStatus(a.f)).toBe('cancelled');
    expect(state.mails.map((mail) => mail.template)).not.toContain('billing.agreement-confirmed');
    expect(
        await mailsOf({ userId: a.f.userId, template: 'billing.attempt-cancelled-cancel' })
    ).toMatchObject([{ payload: expect.objectContaining({ agreement: mailAgreement }) }]);
    expect(state.losses).toEqual([]);
    expect(a.facts).toEqual([]);
    expect(a.coverage).toEqual([]);
}

describe('AC-5.5 each provider site over a withdrawn offer', () => {
    it.each([
        ['version', 0],
        ['version', 1],
        ['agreement', 0],
        ['agreement', 1]
    ] as const)('the notice over a withdrawn %s with %d payments is acknowledged', async (closed, charges) => {
        const a = await authorizedAgreement({ charges });
        await withdraw(a.f, closed);
        expect(await a.sites.notice()).toEqual({ ack: 'OK', outcome: 'NOOP' });
        await expectRejected(a, closed, charges);
    });

    it.each([
        'version',
        'agreement'
    ] as const)('the read by id over a withdrawn %s', async (closed) => {
        const a = await authorizedAgreement({ charges: 1 });
        await withdraw(a.f, closed);
        expect(await a.sites.read()).toMatchObject({ activated: false });
        await expectRejected(a, closed, 1);
    });

    it.each([
        'version',
        'agreement'
    ] as const)('the sweep of paid signups over a withdrawn %s', async (closed) => {
        const a = await authorizedAgreement({ charges: 1 });
        await withdraw(a.f, closed);
        expect(await a.sites.sweep()).toMatchObject({ candidates: 1, activated: 0, failed: 0 });
        await expectRejected(a, closed, 1);
    });

    it('hangs every credited payment on the one mark', async () => {
        const a = await authorizedAgreement({ charges: 2 });
        await withdraw(a.f, 'version');
        await a.sites.notice();
        await expectRejected(a, 'version', 2);
    });

    it('a repeated notice and a repeated read neither mark nor cancel again', async () => {
        const a = await authorizedAgreement({ charges: 1 });
        await withdraw(a.f, 'version');
        await a.sites.notice();
        await activateAgreementPayer(
            { subscriptionId: a.f.payerId, now: a.f.clock.now() },
            a.ports
        );
        await a.sites.read();
        await expectRejected(a, 'version', 1);
    });
});

describe('AC-5.5 the cancellation of the preapproval', () => {
    it('is called only after the commit', async () => {
        const a = await authorizedAgreement();
        await withdraw(a.f, 'version');
        const seen: unknown[] = [];
        a.cancel.mockRestore();
        const original = a.f.provider.cancel.bind(a.f.provider);
        vi.spyOn(a.f.provider, 'cancel').mockImplementation(async (input) => {
            seen.push(await statusesOf(a.f));
            return original(input);
        });
        await a.sites.notice();
        expect(seen).toEqual([rejectedStatuses('version')]);
    });

    it.each([
        ['the provider refuses the call', 'cancel'],
        ['the notice cannot be queued', 'notice']
    ] as const)('when %s, the sweep cancels it later', async (_name, broken) => {
        // Arrange
        const a = await authorizedAgreement({ charges: 1 });
        await withdraw(a.f, 'agreement');
        const { beforeCancel } = a.ports.beforeCancelNotice;
        if (broken === 'cancel') a.cancel.mockRejectedValueOnce(new Error('provider down'));
        else
            a.ports.beforeCancelNotice.beforeCancel = async () => {
                throw new Error('outbox down');
            };

        // Act
        const result = await a.sites.notice();

        // Assert: the rejection stands and its decision waits for the sweep.
        expect(result).toEqual({ ack: 'OK', outcome: 'NOOP' });
        expect(await statusesOf(a.f)).toEqual(rejectedStatuses('agreement'));
        expect(await providerStatus(a.f)).toBe('active');

        a.ports.beforeCancelNotice.beforeCancel = beforeCancel;
        const page = db.reconciliationInventoryModel.listCancellationRetryPage.bind(
            db.reconciliationInventoryModel
        );
        let read = false;
        vi.spyOn(db.reconciliationInventoryModel, 'listCancellationRetryPage').mockImplementation(
            async (query) => {
                if (read) return [];
                read = true;
                return (await page({ ...query, limit: 10_000 })).filter(
                    ({ subscription }) => subscription.userId === a.f.userId
                );
            }
        );
        expect(
            await runOurCancellationRetry(
                { correlationId: crypto.randomUUID(), pageSize: 100 },
                a.ports
            )
        ).toMatchObject({ rowsRead: 1, confirmed: 1, rowsFailed: 0 });
        expect(await providerStatus(a.f)).toBe('cancelled');
        // The retry asks with the same notice the act asked with: one mail in all.
        expect(
            await mailsOf({ userId: a.f.userId, template: 'billing.attempt-cancelled-cancel' })
        ).toHaveLength(1);
    });
});

describe('what the closed offer guard never does', () => {
    it('a second activation of a live agreement does not cancel it, whatever its version says', async () => {
        const a = await authorizedAgreement();
        await a.sites.notice();
        expect(await statusesOf(a.f)).toEqual(Array.from({ length: 6 }, () => 'ACTIVE'));
        const again = await activateAgreementPayer(
            { subscriptionId: a.f.payerId, now: a.f.clock.now() },
            a.ports
        );
        expect(again).toEqual({ activated: false, terminal: true });
        expect(await statusesOf(a.f)).toEqual(Array.from({ length: 6 }, () => 'ACTIVE'));
        expect(a.cancel).not.toHaveBeenCalled();
        expect((await agreementState(a.f)).marks).toEqual([]);
    });

    it('a withdrawal that commits while the activation waits for the agreement wins', async () => {
        // Arrange: the withdrawal holds the agreement on its own connection.
        const a = await authorizedAgreement({ charges: 1 });
        let notifying: ReturnType<typeof a.sites.notice> | undefined;

        // Act
        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .select()
                .from(db.agreements)
                .where(db.eq(db.agreements.id, a.f.agreementId))
                .for('update');
            notifying = a.sites.notice();
            await waitForLockWaiters();
            await tx
                .update(db.agreementVersions)
                .set({ status: 'WITHDRAWN', closedAt: a.f.clock.now() })
                .where(db.eq(db.agreementVersions.id, a.f.versionId));
        });

        // Assert
        expect(await notifying).toEqual({ ack: 'OK', outcome: 'NOOP' });
        await expectRejected(a, 'version', 1);
    });

    it('a failed mark rolls the payer and the children back, and calls nothing', async () => {
        const a = await authorizedAgreement();
        await withdraw(a.f, 'version');
        vi.spyOn(db.reconciliationMarkModel, 'findOpen').mockRejectedValueOnce(
            new Error('mark failed')
        );
        expect((await a.sites.notice()).ack).toBe('ERROR');
        expect((await statusesOf(a.f)).slice(0, 4)).toEqual(four('PENDING_AUTHORIZATION'));
        expect(a.cancel).not.toHaveBeenCalled();
        expect(await decisionsOf({ payerId: a.f.payerId, reason: 'S40' })).toEqual([]);
    });

    it('a MANUAL payer of a closed offer is refused and nothing is written', async () => {
        const f = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, state: 'PENDING', paymentMethod: 'MANUAL' })
        );
        const clock = { now: () => new Date('2026-12-26T12:00:00Z') };
        await withdraw({ ...f, clock }, 'version');
        await expect(
            activateAgreementPayer(
                { subscriptionId: f.payerId, now: clock.now() },
                recordingPorts({ provider: f.provider, clock } as unknown as Parameters<
                    typeof recordingPorts
                >[0]).ports
            )
        ).rejects.toThrow('Agreement offer is closed');
        expect((await agreementState(f)).payer.status).toBe('PENDING_AUTHORIZATION');
    });
});
