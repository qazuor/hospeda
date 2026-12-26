// HOS-3576 (A2.36): the provider cancels the authorization, so the agreement ends (S49, AG4).
import { eq, subscriptions } from '@repo/db';
import type { NoticeDelivery } from '@repo/payments';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { mirrorProviderCancellationOnActive } from '../../../src/services/billing/notice/mirror-cancelled-on-active.js';
import { processProviderNotice } from '../../../src/services/billing/notice/process-provider-notice.service.js';
import { createProviderNoticeMirrorDelegates } from '../../../src/services/billing/notice/provider-notice-delegates.js';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger.js';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { driftChild } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    ENDED,
    endableAgreement,
    lineVerticals,
    staffActor,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import {
    cancelPayerAs,
    readAgreementEnd,
    waitForBlockedWriter
} from './support/agreement-end-fixtures.js';
import {
    agreementState,
    creditedCharge,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;

/** A paid agreement whose authorization the customer (or the provider) cancelled there. */
async function cancelledAtProvider(state: 'ACTIVE' | 'GRACE' = 'ACTIVE') {
    const a = await endableAgreement({ promptNotices: true });
    const { f } = a;
    await creditedCharge(f, a.ports);
    f.clock.advance({ ms: DAY_MS });
    if (state === 'GRACE') {
        const graceStartedAt = f.clock.now();
        const graceEndsAt = new Date(graceStartedAt.getTime() + 7 * DAY_MS);
        for (const id of [f.payerId, ...f.childIds])
            await getServiceTestDb()
                .update(subscriptions)
                .set({ status: 'GRACE_PERIOD', graceStartedAt, graceEndsAt })
                .where(eq(subscriptions.id, id));
        f.clock.advance({ ms: DAY_MS });
    }
    f.provider.takeDeliveries();
    await f.provider.cancel({ authorizationId: f.authorizationId });
    f.clock.advance({ ms: DAY_MS / 24 });
    a.facts.length = 0;
    a.coverage.length = 0;
    const cancel = vi.spyOn(f.provider, 'cancel');
    const ports = { ...a.ports, payments: creditedPaymentsFromLedger };
    let delivery: NoticeDelivery | undefined;
    for (const candidate of f.provider.takeDeliveries().deliveries)
        if ((await f.provider.decodeNotice(candidate)).resourceKind === 'authorization')
            delivery = candidate;
    if (!delivery) throw new Error('The provider sent no authorization notice');
    const notice = delivery;
    return {
        ...a,
        cancel,
        ports,
        notify: () =>
            processProviderNotice(
                { channel: 'WEBHOOKS', delivery: notice },
                { ...ports, delegates: createProviderNoticeMirrorDelegates(ports) }
            )
    };
}

describe('the provider cancels the authorization of an agreement', () => {
    it.each([
        ['ACTIVE', 'APPLIED'],
        ['GRACE', 'DELEGATED']
    ] as const)('from %s ends payer, children and agreement, with no fact', async (state, outcome) => {
        // Arrange
        const { f, notify, cancel, facts, coverage } = await cancelledAtProvider(state);

        // Act
        const result = await notify();

        // Assert
        expect(result).toEqual({ ack: 'OK', outcome });
        const now = f.clock.now();
        expect(await statusesOf(f)).toEqual(ENDED);
        const end = await readAgreementEnd(getServiceTestDb(), f);
        expect(end.agreement).toMatchObject({ endReason: 'PROVIDER_CANCELLED', endedAt: now });
        expect(end.payer).toMatchObject({
            serviceEndsAt: now,
            graceStartedAt: null,
            graceEndsAt: null
        });
        expect(end.losses.map((loss) => loss.vertical).sort()).toEqual(lineVerticals);
        expect(end.marks).toEqual([]);
        expect(coverage.map((event) => event.vertical).sort()).toEqual(lineVerticals);
        expect(facts).toEqual([]);
        expect(cancel).not.toHaveBeenCalled();
    });

    it.each([
        'ACTIVE',
        'GRACE'
    ] as const)('a repeated notice from %s changes nothing', async (state) => {
        const { f, notify, coverage } = await cancelledAtProvider(state);
        await notify();
        const before = await agreementState(f);
        coverage.length = 0;
        f.clock.advance({ ms: DAY_MS });
        await notify();
        expect(await agreementState(f)).toEqual(before);
        expect(coverage).toEqual([]);
    });

    it.each([
        'ACTIVE',
        'GRACE'
    ] as const)('a terminal child does not stop it from %s', async (state) => {
        const { f, notify } = await cancelledAtProvider(state);
        const [terminal = ''] = f.childIds;
        await driftChild({ tx: getServiceTestDb(), childId: terminal, status: 'ABANDONED' });
        await notify();
        const after = await agreementState(f);
        for (const child of after.children)
            expect(child.status).toBe(child.id === terminal ? 'ABANDONED' : 'CANCELLED');
        expect(after.agreement).toBe('ENDED');
        expect(after.marks).toEqual([
            expect.objectContaining({ subscriptionId: terminal, liftedAt: null })
        ]);
    });

    it.each([
        'ACTIVE',
        'GRACE'
    ] as const)('a notice from %s waits for a staff end and then changes nothing', async (state) => {
        const { f, notify, coverage } = await cancelledAtProvider(state);
        const db = getServiceTestDb();
        const pending: { notice?: ReturnType<typeof notify> } = {};
        const endedAt = f.clock.now();
        await cancelPayerAs({
            db,
            payerId: f.payerId,
            cause: 'STAFF_CANCELLED',
            now: endedAt,
            whileLocked: async () => {
                pending.notice = notify();
                await waitForBlockedWriter();
            }
        });
        await pending.notice;
        const end = await readAgreementEnd(db, f);
        expect(end.agreement).toMatchObject({ endReason: 'STAFF_CANCELLED', endedAt });
        expect(end.losses).toHaveLength(3);
        expect(coverage).toEqual([]);
    });

    it('says whether it wrote, and writes nothing once the payer left ACTIVE', async () => {
        const { f, ports } = await cancelledAtProvider();
        const mirror = () =>
            mirrorProviderCancellationOnActive(
                { subscriptionId: f.payerId, readAt: f.clock.now() },
                { ...ports, successionCloser: { closeSuccession: vi.fn() } }
            );
        const db = getServiceTestDb();
        const setStatus = (status: 'SUSPENDED' | 'ACTIVE') =>
            db.update(subscriptions).set({ status }).where(eq(subscriptions.id, f.payerId));
        await setStatus('SUSPENDED');
        const before = await agreementState(f);
        expect(await mirror()).toBe(false);
        expect(await agreementState(f)).toEqual(before);
        await setStatus('ACTIVE');
        expect(await mirror()).toBe(true);
        expect(await statusesOf(f)).toEqual(ENDED);
    });

    it('a staff cancel racing the notice in grace ends it once, by whoever came first', async () => {
        const { f, notify, ports, facts, coverage } = await cancelledAtProvider('GRACE');
        const actor = await staffActor();
        const [, cancelled] = await Promise.all([
            notify(),
            cancelDirectSubscription({ actor, subscriptionId: f.payerId }, ports)
        ]);
        expect(await statusesOf(f)).toEqual(ENDED);
        const end = await readAgreementEnd(getServiceTestDb(), f);
        const byStaff = cancelled.outcome === 'CANCELLED';
        expect(end.agreement.endReason).toBe(byStaff ? 'STAFF_CANCELLED' : 'PROVIDER_CANCELLED');
        expect(facts).toHaveLength(byStaff ? 1 : 0);
        expect(coverage).toHaveLength(3);
        expect(end.losses).toHaveLength(3);
    });

    it('the notice of our own arrears cancellation leaves a suspended agreement suspended', async () => {
        const { f, notify, coverage } = await cancelledAtProvider();
        for (const id of [f.payerId, ...f.childIds])
            await getServiceTestDb()
                .update(subscriptions)
                .set({ status: 'SUSPENDED' })
                .where(eq(subscriptions.id, id));
        const before = await agreementState(f);
        expect(await notify()).toEqual({ ack: 'OK', outcome: 'NOOP' });
        expect(await agreementState(f)).toEqual(before);
        expect(coverage).toEqual([]);
    });
});
