// HOS-3555 (A2.23): the first charge of an agreement is rejected (S16, S44, AG4, AC-5.3).
import { getDb, payments, type reconciliationMarks } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { recordChargeFact } from '../../../src/services/billing/payment/record-charge-fact.service.js';
import { createPendingFirstChargeDeclineCheck } from '../../../src/services/billing/reconciliation/sweep/pending-first-charge-check.js';
import { declineFirstCharge } from '../../../src/services/billing/subscription/decline-first-charge.service.js';
import { driftChild } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    decisionsOf,
    lineVerticals,
    mailAgreement,
    mailsOf,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import { readAgreementEnd } from './support/agreement-end-fixtures.js';
import {
    agreementState,
    linkedAgreement,
    recordingPorts,
    rejectedCycle,
    retireAgreements,
    threeLines,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const REASON = 'cc_rejected_insufficient_amount';
const four = (status: string) => Array.from({ length: 4 }, () => status);
const DECLINED = [...four('CHARGE_DECLINED'), 'ENDED', 'ENDED'];

/** An offered agreement whose first charge was rejected before the customer's card was approved. */
async function rejectedOffer(input: { readonly cancelled: boolean }) {
    const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
    const { chargeId } = await f.provider.declineCharge({
        authorizationId: f.authorizationId,
        declineReason: REASON
    });
    if (input.cancelled) await f.provider.cancel({ authorizationId: f.authorizationId });
    const recording = recordingPorts(f);
    const cancel = vi.spyOn(f.provider, 'cancel');
    return {
        ...recording,
        f,
        chargeId,
        cancel,
        notice: () => recordChargeFact({ chargeId }, recording.ports)
    };
}

/** An agreement that started and never paid: its first charge is rejected. */
async function unpaidAgreement(input: { readonly delivered?: boolean } = {}) {
    const a = await rejectedCycle({
        paid: false,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: input.delivered ?? true })
    });
    return { ...a, cancel: vi.spyOn(a.f.provider, 'cancel') };
}

describe('AC-5.3 an offered agreement', () => {
    it('closes the attempt, keeps the offer and gives no access', async () => {
        // Arrange
        const a = await rejectedOffer({ cancelled: true });

        // Act
        const result = await a.notice();

        // Assert
        expect(result).toMatchObject({
            outcome: 'DECLINED',
            decline: { outcome: 'DECLINED', cancelCall: 'NOT_NEEDED', successionClosed: false }
        });
        expect(await statusesOf(a.f)).toEqual([...four('CHARGE_DECLINED'), 'OFFERED', 'OFFERED']);
        const state = await agreementState(a.f);
        expect(state.losses).toEqual([]);
        expect(state.marks).toEqual([]);
        expect(a.coverage).toEqual([]);
        expect(a.cancel).not.toHaveBeenCalled();
        expect(await decisionsOf({ payerId: a.f.payerId, reason: 'S16' })).toEqual([]);
        expect(state.mails.map(({ template, payload }) => ({ template, payload }))).toEqual([
            {
                template: 'billing.signup-declined',
                payload: {
                    subscriptionId: a.f.payerId,
                    locale: 'es',
                    agreement: mailAgreement,
                    accountUnclaimed: false,
                    declineReason: REASON,
                    successionPredecessor: false
                }
            }
        ]);
    });

    it('stays pending while the authorization is alive: the customer may still pay', async () => {
        const a = await rejectedOffer({ cancelled: false });
        expect(await a.notice()).toMatchObject({
            decline: { outcome: 'NOT_APPLICABLE', reason: 'AUTHORIZATION_NOT_CANCELLED' }
        });
        expect(await statusesOf(a.f)).toEqual([
            ...four('PENDING_AUTHORIZATION'),
            'OFFERED',
            'OFFERED'
        ]);
        expect(a.cancel).not.toHaveBeenCalled();
        expect(a.facts).toMatchObject([{ kind: 'CHARGE_REJECTED', nextState: 'UNCHANGED' }]);
    });

    it('is closed by the reconciliation sweep when the authorization is cancelled later', async () => {
        // Arrange: the notice came first, with the authorization still alive.
        const a = await rejectedOffer({ cancelled: false });
        await a.notice();
        await a.f.provider.cancel({ authorizationId: a.f.authorizationId });
        const act = { kind: 'decision' as const, startedAt: a.f.clock.now() };
        const read = await a.f.provider.readAuthorization({
            authorizationId: a.f.authorizationId
        });
        const { payer } = await agreementState(a.f);

        // Act
        await createPendingFirstChargeDeclineCheck(a.ports)({
            subscription: payer,
            read,
            act
        } as Parameters<ReturnType<typeof createPendingFirstChargeDeclineCheck>>[0]);

        // Assert
        expect(await statusesOf(a.f)).toEqual([...four('CHARGE_DECLINED'), 'OFFERED', 'OFFERED']);
    });
});

describe('S16 on an agreement that had started', () => {
    it('ends payer, children and agreement, once per vertical, and cancels after the commit', async () => {
        // Arrange
        const a = await unpaidAgreement();
        const seenAtCancel: unknown[] = [];
        const realCancel = a.f.provider.cancel.bind(a.f.provider);
        a.cancel.mockImplementation(async (input) => {
            seenAtCancel.push(await statusesOf(a.f));
            a.cancel.mockRestore();
            return realCancel(input);
        });

        // Act
        const result = await a.notice();

        // Assert
        expect(result).toMatchObject({
            outcome: 'DECLINED',
            decline: { outcome: 'DECLINED', cancelCall: 'SENT' }
        });
        expect(seenAtCancel).toEqual([DECLINED]);
        expect(await statusesOf(a.f)).toEqual(DECLINED);
        const end = await readAgreementEnd(getServiceTestDb(), a.f);
        expect(end.agreement).toMatchObject({
            endReason: 'FIRST_CHARGE_DECLINED',
            endedAt: a.f.clock.now()
        });
        expect(end.losses.map((loss) => loss.vertical).sort()).toEqual(lineVerticals);
        expect(end.marks).toEqual([]);
        expect(a.coverage.map((event) => event.vertical).sort()).toEqual(lineVerticals);
        expect(await decisionsOf({ payerId: a.f.payerId, reason: 'S16' })).toHaveLength(1);
        const live = await a.f.provider.readAuthorization({
            authorizationId: a.f.authorizationId
        });
        expect(live.snapshot.status).toBe('cancelled');
    });

    it('AC-11.1 publishes one rejected charge, of the payer, however many times it arrives', async () => {
        const a = await unpaidAgreement();
        await a.notice();
        await a.notice();
        const [payment] = (await getServiceTestDb().select().from(payments)).filter(
            (row) => row.subscriptionId === a.f.payerId
        );
        expect(a.facts).toEqual([
            {
                kind: 'CHARGE_REJECTED',
                userId: a.f.userId,
                subscriptionId: a.f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.arrayContaining(lineVerticals),
                lineCount: 3,
                actorKind: 'SYSTEM',
                occurredAt: payment?.factAt,
                paymentId: payment?.id,
                amountMinor: 1500,
                currency: 'ARS',
                isFirstCharge: true,
                nextState: 'CHARGE_DECLINED',
                hasRetryWindow: expect.any(Boolean)
            }
        ]);
        expect('vertical' in (a.facts[0] ?? {})).toBe(false);
        expect(
            await mailsOf({ userId: a.f.userId, template: 'billing.signup-declined' })
        ).toHaveLength(1);
        expect(a.coverage).toHaveLength(3);
    });

    it('a cancellation that cannot go out yet is left decided for the sweep', async () => {
        const a = await unpaidAgreement({ delivered: false });
        expect(await a.notice()).toMatchObject({ decline: { cancelCall: 'DEFERRED' } });
        expect(a.cancel).not.toHaveBeenCalled();
        expect(await statusesOf(a.f)).toEqual(DECLINED);
        expect(await decisionsOf({ payerId: a.f.payerId, reason: 'S16' })).toHaveLength(1);
    });

    it.each([
        ['the provider refuses the call', 'cancel'],
        ['the notice cannot be queued', 'notice']
    ] as const)('when %s the end stands and the sweep keeps its decision', async (_name, broken) => {
        const a = await unpaidAgreement();
        if (broken === 'cancel') a.cancel.mockRejectedValue(new Error('provider down'));
        else
            a.ports.beforeCancelNotice.beforeCancel = async () => {
                throw new Error('outbox down');
            };
        expect(await a.notice()).toMatchObject({ decline: { cancelCall: 'FAILED' } });
        expect(await statusesOf(a.f)).toEqual(DECLINED);
        expect(a.coverage).toHaveLength(3);
        expect(await decisionsOf({ payerId: a.f.payerId, reason: 'S16' })).toHaveLength(1);
    });

    it('a drifted child is marked and does not stop the end', async () => {
        const a = await unpaidAgreement();
        const [drifted = ''] = a.f.childIds;
        await driftChild({ tx: getServiceTestDb(), childId: drifted, status: 'SUSPENDED' });
        await a.notice();
        const state = await agreementState(a.f);
        expect(state.payer.status).toBe('CHARGE_DECLINED');
        for (const child of state.children)
            expect(child.status).toBe(child.id === drifted ? 'SUSPENDED' : 'CHARGE_DECLINED');
        expect(state.agreement).toBe('ENDED');
        expect(state.marks.map((mark) => [mark.reason, mark.subscriptionId])).toEqual([
            ['HIJA_DE_ACUERDO_DESALINEADA', drifted]
        ] satisfies [typeof reconciliationMarks.$inferSelect.reason, string][]);
    });
});

describe('a rejected charge against a credited one, on two connections', () => {
    it('the credit commits first: nothing ends and the authorization stays alive', async () => {
        // Arrange: S16 read "rejected and unpaid"; a credit gets the payer row before it.
        const a = await unpaidAgreement();
        let declining: ReturnType<typeof declineFirstCharge> | undefined;

        // Act
        await getDb().transaction(async (tx) => {
            const scope = await import(
                '../../../src/services/billing/agreement/agreement-scope-lock.js'
            );
            await scope.lockAgreementScopeForPayer({ tx, payerSubscriptionId: a.f.payerId });
            declining = declineFirstCharge({ chargeId: a.chargeId }, a.ports);
            await waitForLockWaiters();
            await tx.insert(payments).values({
                subscriptionId: a.f.payerId,
                amount: 1500,
                currency: 'ARS',
                status: 'SUCCEEDED',
                provider: 'fake',
                providerFactId: crypto.randomUUID(),
                factAt: a.f.clock.now()
            });
        });

        // Assert
        expect(await declining).toEqual({
            outcome: 'NOT_APPLICABLE',
            reason: 'HAS_CREDITED_PAYMENT'
        });
        expect(a.cancel).not.toHaveBeenCalled();
        expect(await statusesOf(a.f)).toEqual([...four('ACTIVE'), 'ACTIVE', 'ACTIVE']);
        expect((await agreementState(a.f)).mails).toEqual([]);
        expect(await decisionsOf({ payerId: a.f.payerId, reason: 'S16' })).toEqual([]);
    });

    it('two declines that both read it active: one ends it, the other reports the lost race', async () => {
        // Arrange
        const a = await unpaidAgreement();
        let declining: ReturnType<typeof declineFirstCharge>[] = [];

        // Act: both pass their first reads and queue on the agreement before either writes.
        await getDb().transaction(async (tx) => {
            const scope = await import(
                '../../../src/services/billing/agreement/agreement-scope-lock.js'
            );
            await scope.lockAgreementScopeForPayer({ tx, payerSubscriptionId: a.f.payerId });
            declining = [1, 2].map(() => declineFirstCharge({ chargeId: a.chargeId }, a.ports));
            await waitForLockWaiters(2);
        });
        const results = await Promise.all(declining);

        // Assert
        expect(results.filter(({ outcome }) => outcome === 'DECLINED')).toHaveLength(1);
        expect(results).toContainEqual({ outcome: 'NOT_APPLICABLE', reason: 'LOST_RACE' });
        expect(a.cancel).toHaveBeenCalledTimes(1);
        expect(await statusesOf(a.f)).toEqual(DECLINED);
    });

    it('two rejected notices at once end it once', async () => {
        const a = await unpaidAgreement();
        await Promise.all([a.notice(), a.notice()]);
        expect(await statusesOf(a.f)).toEqual(DECLINED);
        expect(
            await mailsOf({ userId: a.f.userId, template: 'billing.signup-declined' })
        ).toHaveLength(1);
        expect(a.coverage).toHaveLength(3);
        expect(await decisionsOf({ payerId: a.f.payerId, reason: 'S16' })).toHaveLength(1);
    });
});
