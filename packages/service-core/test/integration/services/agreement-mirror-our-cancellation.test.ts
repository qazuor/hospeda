// HOS-3572 (A2.37): our own cancellation, seen at the provider, schedules the agreement's end (S48).
import { eq, subscriptions } from '@repo/db';
import type { NoticeDelivery } from '@repo/payments';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { mirrorOurCancellationOnActive } from '../../../src/services/billing/notice/mirror-our-cancellation-on-active.js';
import { processProviderNotice } from '../../../src/services/billing/notice/process-provider-notice.service.js';
import { createProviderNoticeMirrorDelegates } from '../../../src/services/billing/notice/provider-notice-delegates.js';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger.js';
import { driftChild } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    endableAgreement,
    lineVerticals,
    mailAgreement,
    mailsOf,
    SCHEDULED,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import {
    agreementState,
    creditedCharge,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;
const template = 'billing.paid-after-cancellation';

/** An agreement we decided to cancel, that was paid while the provider was cancelling it. */
async function cancelledByUs(
    input: { readonly cycle?: 'monthly' | 'annual'; readonly paid?: boolean } = {}
) {
    const { cycle = 'monthly', paid = true } = input;
    const a = await endableAgreement({ promptNotices: true, cycle });
    const { f } = a;
    if (paid) await creditedCharge(f, a.ports);
    f.clock.advance({ ms: DAY_MS });
    await a.ports.beforeCancelNotice.beforeCancel({
        subscriptionId: f.payerId,
        userId: f.userId,
        kind: 'AUTHORIZATION_EXPIRED'
    });
    f.provider.takeDeliveries();
    await f.provider.cancel({ authorizationId: f.authorizationId });
    f.clock.advance({ ms: DAY_MS / 24 });
    a.facts.length = 0;
    a.coverage.length = 0;
    const ports = { ...a.ports, payments: creditedPaymentsFromLedger };
    let cancelled: NoticeDelivery | undefined;
    for (const candidate of f.provider.takeDeliveries().deliveries)
        if ((await f.provider.decodeNotice(candidate)).resourceKind === 'authorization')
            cancelled = candidate;
    if (!cancelled) throw new Error('The provider sent no authorization notice');
    const delivery = cancelled;
    return {
        ...a,
        ports,
        cancel: vi.spyOn(f.provider, 'cancel'),
        notify: () =>
            processProviderNotice(
                { channel: 'WEBHOOKS', delivery },
                { ...ports, delegates: createProviderNoticeMirrorDelegates(ports) }
            )
    };
}

describe('AC-7.1 our cancellation of a paid agreement, seen at the provider', () => {
    it.each([
        ['monthly', '2027-01-26T12:00:00.000Z'],
        ['annual', '2027-12-26T12:00:00.000Z']
    ] as const)('%s: payer and children end with the paid period', async (cycle, end) => {
        // Arrange
        const { f, notify, cancel, facts, coverage } = await cancelledByUs({ cycle });
        const serviceEndsAt = new Date(end);

        // Act
        const result = await notify();

        // Assert
        expect(result.ack).toBe('OK');
        expect(await statusesOf(f)).toEqual(SCHEDULED);
        const state = await agreementState(f);
        for (const row of [state.payer, ...state.children])
            expect(row.serviceEndsAt).toEqual(serviceEndsAt);
        expect(state.losses).toEqual([]);
        expect(state.marks).toEqual([]);
        expect(coverage.map((event) => [event.vertical, event.change]).sort()).toEqual(
            lineVerticals.map((vertical) => [vertical, 'CHANGED'])
        );
        // AC-11.1: one fact, of the payer.
        expect(facts).toEqual([
            {
                kind: 'CANCEL_SCHEDULED',
                userId: f.userId,
                subscriptionId: f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.arrayContaining(lineVerticals),
                lineCount: 3,
                actorKind: 'SYSTEM',
                occurredAt: f.clock.now(),
                serviceEndsAt,
                basis: 'PAID_PERIOD'
            }
        ]);
        expect('vertical' in (facts[0] ?? {})).toBe(false);
        expect(cancel).not.toHaveBeenCalled();
        const mails = await mailsOf({ userId: f.userId, template });
        expect(mails.map((mail) => mail.payload)).toEqual([
            {
                subscriptionId: f.payerId,
                serviceEndsAt: end,
                recurringAddonsCut: false,
                locale: 'es',
                accountUnclaimed: false,
                agreement: mailAgreement
            }
        ]);
    });

    it('the agreed cycle decides the date, not the cadence the provider reports', async () => {
        const { f, ports } = await cancelledByUs({ cycle: 'annual' });
        expect(
            await mirrorOurCancellationOnActive(
                { subscriptionId: f.payerId, readAt: f.clock.now(), everyMonths: 1 },
                ports
            )
        ).toMatchObject({
            outcome: 'SCHEDULED',
            serviceEndsAt: new Date('2027-12-26T12:00:00.000Z')
        });
    });

    it('a repeated notice changes nothing', async () => {
        const { f, notify, facts, coverage } = await cancelledByUs();
        await notify();
        const before = await agreementState(f);
        f.clock.advance({ ms: DAY_MS });
        await notify();
        expect(await agreementState(f)).toEqual(before);
        expect(facts).toHaveLength(1);
        expect(coverage).toHaveLength(3);
    });

    it('two connections schedule it once', async () => {
        const { f, ports, facts, coverage } = await cancelledByUs();
        const mirror = () =>
            mirrorOurCancellationOnActive(
                { subscriptionId: f.payerId, readAt: f.clock.now(), everyMonths: 1 },
                ports
            );
        let racing: Promise<Awaited<ReturnType<typeof mirror>>[]> | undefined;
        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, f.payerId))
                .for('update');
            racing = Promise.all([mirror(), mirror()]);
            await waitForLockWaiters(2);
        });
        expect((await racing)?.map((result) => result.outcome).sort()).toEqual([
            'LOST_RACE',
            'SCHEDULED'
        ]);
        expect(facts).toHaveLength(1);
        expect(coverage).toHaveLength(3);
        expect(await mailsOf({ userId: f.userId, template })).toHaveLength(1);
    });

    it('a drifted child is marked and the others follow', async () => {
        const { f, notify } = await cancelledByUs();
        const [drifted = ''] = f.childIds;
        await driftChild({ tx: getServiceTestDb(), childId: drifted, status: 'SUSPENDED' });
        await notify();
        const state = await agreementState(f);
        expect(state.payer.status).toBe('CANCEL_SCHEDULED');
        for (const child of state.children)
            expect(child.status).toBe(child.id === drifted ? 'SUSPENDED' : 'CANCEL_SCHEDULED');
        expect(state.marks.map((mark) => mark.subscriptionId)).toEqual([drifted]);
    });

    it('with no paid period the service ends when the cancellation was read', async () => {
        const { f, ports, facts } = await cancelledByUs({ paid: false });
        await mirrorOurCancellationOnActive(
            { subscriptionId: f.payerId, readAt: f.clock.now(), everyMonths: 1 },
            ports
        );
        const state = await agreementState(f);
        for (const row of [state.payer, ...state.children])
            expect(row.serviceEndsAt).toEqual(f.clock.now());
        expect(facts).toMatchObject([{ kind: 'CANCEL_SCHEDULED', basis: 'NOW' }]);
    });
});
