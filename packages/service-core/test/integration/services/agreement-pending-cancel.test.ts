// HOS-3556 (A2.22): the customer cancels the pending attempt of an agreement (S40, S43).
import {
    and,
    coveredPeriods,
    domainEvent,
    eq,
    getDb,
    idempotencyKeys,
    manualPayments,
    payments,
    providerLinks,
    reconciliationInventoryModel
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { abandonPendingAgreementPayer } from '../../../src/services/billing/agreement/abandon-pending-agreement-payer.js';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer.js';
import { cancelPendingAttempt } from '../../../src/services/billing/subscription/cancel-pending-attempt.service.js';
import { driftChild, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.js';
import {
    agreementState,
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

async function pendingAttempt(input: Parameters<typeof linkedAgreement>[0] = {}) {
    const f = await linkedAgreement({
        state: 'PENDING',
        lines: [{ vertical: 'venue' }, { vertical: 'partner' }],
        ...input
    });
    await getServiceTestDb()
        .insert(idempotencyKeys)
        .values({
            key: crypto.randomUUID(),
            operation: 'PREAPPROVAL_CREATE',
            subjectId: f.payerId,
            result: {
                authorizationId: f.authorizationId,
                applied: true,
                checkoutUrl: 'https://checkout.example.test/'
            },
            completedAt: f.clock.now()
        });
    return { f, ...recordingPorts(f) };
}

/** The recorded S40 decisions of a payer. */
async function decisionsOf(payerId: string) {
    return getServiceTestDb()
        .select()
        .from(domainEvent)
        .where(and(eq(domainEvent.entityId, payerId), eq(domainEvent.reason, 'S40')));
}

const statuses = (state: Awaited<ReturnType<typeof agreementState>>) => [
    state.payer.status,
    ...state.children.map((child) => child.status),
    state.version,
    state.agreement
];
const UNTOUCHED = [
    'PENDING_AUTHORIZATION',
    'PENDING_AUTHORIZATION',
    'PENDING_AUTHORIZATION',
    'OFFERED',
    'OFFERED'
];
const ABANDONED = ['ABANDONED', 'ABANDONED', 'ABANDONED', 'OFFERED', 'OFFERED'];

describe('cancelPendingAttempt on an agreement payer', () => {
    it('abandons payer and children, keeps the offer, and cancels only after the commit', async () => {
        // Arrange
        const { f, ports, facts, coverage } = await pendingAttempt();
        const seenAtCancel: unknown[] = [];
        const realCancel = f.provider.cancel.bind(f.provider);
        const cancel = vi.spyOn(f.provider, 'cancel').mockImplementation(async (input) => {
            seenAtCancel.push(statuses(await agreementState(f)));
            return realCancel(input);
        });

        // Act
        const result = await cancelPendingAttempt(
            { subscriptionId: f.payerId, userId: f.userId },
            ports
        );

        // Assert
        expect(result).toEqual({ subscriptionId: f.payerId, outcome: 'ABANDONED' });
        const state = await agreementState(f);
        expect(statuses(state)).toEqual(ABANDONED);
        expect(seenAtCancel).toEqual([ABANDONED]);
        expect(cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: f.authorizationId });
        expect(await decisionsOf(f.payerId)).toHaveLength(1);
        expect(ports.beforeCancelNotice.beforeCancel).toHaveBeenCalledExactlyOnceWith({
            subscriptionId: f.payerId,
            userId: f.userId,
            kind: 'ATTEMPT_CANCELLED'
        });
        // Nothing was ever covered, and an agreement reports no CHECKOUT_ABANDONED.
        expect(state.losses).toEqual([]);
        expect(coverage).toEqual([]);
        expect(facts).toEqual([]);
    });

    it('a repeated cancel answers ALREADY_ABANDONED and does nothing', async () => {
        const { f, ports } = await pendingAttempt();
        const input = { subscriptionId: f.payerId, userId: f.userId };
        await cancelPendingAttempt(input, ports);
        const cancel = vi.spyOn(f.provider, 'cancel');
        expect((await cancelPendingAttempt(input, ports)).outcome).toBe('ALREADY_ABANDONED');
        expect(cancel).not.toHaveBeenCalled();
        expect(await decisionsOf(f.payerId)).toHaveLength(1);
    });

    it('refuses when the provider already authorized it, and the activation proceeds', async () => {
        // Arrange
        const { f, ports } = await pendingAttempt({ approved: true });
        const cancel = vi.spyOn(f.provider, 'cancel');

        // Act and assert
        await expect(
            cancelPendingAttempt({ subscriptionId: f.payerId, userId: f.userId }, ports)
        ).rejects.toMatchObject({ code: 'ALREADY_EXISTS', reason: 'COMMITMENT_TAKEN' });
        expect(statuses(await agreementState(f))).toEqual(UNTOUCHED);
        expect(cancel).not.toHaveBeenCalled();
        expect(await decisionsOf(f.payerId)).toEqual([]);
        const activation = await activateAgreementPayer(
            { subscriptionId: f.payerId, now: f.clock.now() },
            ports
        );
        expect(activation.activated).toBe(true);
    });

    it('answers another customer as not found', async () => {
        const { f, ports } = await pendingAttempt();
        await expect(
            cancelPendingAttempt({ subscriptionId: f.payerId, userId: crypto.randomUUID() }, ports)
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(statuses(await agreementState(f))).toEqual(UNTOUCHED);
    });

    it('refuses when the preapproval changed between the read and the lock', async () => {
        // Arrange
        const { f, ports } = await pendingAttempt();
        const realRead = f.provider.readAuthorization.bind(f.provider);
        vi.spyOn(f.provider, 'readAuthorization').mockImplementation(async (input) => {
            const read = await realRead(input);
            await getServiceTestDb()
                .update(providerLinks)
                .set({ providerId: crypto.randomUUID() })
                .where(eq(providerLinks.subscriptionId, f.payerId));
            return read;
        });

        // Act and assert
        await expect(
            cancelPendingAttempt({ subscriptionId: f.payerId, userId: f.userId }, ports)
        ).rejects.toMatchObject({ reason: 'COMMITMENT_TAKEN' });
        expect(statuses(await agreementState(f))).toEqual(UNTOUCHED);
        expect(await decisionsOf(f.payerId)).toEqual([]);
    });

    it('a failed decision record rolls the payer and the children back', async () => {
        // Arrange
        const { f, ports } = await pendingAttempt();
        const cancel = vi.spyOn(f.provider, 'cancel');
        const { domainEventModel } = await import('@repo/db');
        const insert = vi
            .spyOn(domainEventModel, 'insert')
            .mockRejectedValueOnce(new Error('event insert failed'));

        // Act and assert
        await expect(
            cancelPendingAttempt({ subscriptionId: f.payerId, userId: f.userId }, ports)
        ).rejects.toThrow('event insert failed');
        insert.mockRestore();
        expect(statuses(await agreementState(f))).toEqual(UNTOUCHED);
        expect(cancel).not.toHaveBeenCalled();
    });

    it('AC-5.8 a failed provider cancel keeps the decision; a later charge is kept and activates nothing', async () => {
        // Arrange
        const { f, ports, facts } = await pendingAttempt();
        const cancel = vi
            .spyOn(f.provider, 'cancel')
            .mockRejectedValue(new Error('provider unavailable'));

        // Act
        const result = await cancelPendingAttempt(
            { subscriptionId: f.payerId, userId: f.userId },
            ports
        );
        await f.provider.approve({ authorizationId: f.authorizationId });
        const { chargeId, recorded } = await creditedCharge(f, ports);
        const activation = await activateAgreementPayer(
            { subscriptionId: f.payerId, now: f.clock.now() },
            ports
        );

        // Assert
        expect(result.outcome).toBe('ABANDONED');
        expect(cancel).toHaveBeenCalled();
        expect(
            (
                await reconciliationInventoryModel.findCancellationDecision({
                    subscriptionId: f.payerId
                })
            )?.transition
        ).toBe('S40');
        expect(recorded.outcome).toBe('CREDITED');
        const [payment] = await getServiceTestDb()
            .select()
            .from(payments)
            .where(eq(payments.providerFactId, chargeId));
        expect(payment).toMatchObject({ status: 'SUCCEEDED', subscriptionId: f.payerId });
        expect(
            await getServiceTestDb()
                .select()
                .from(coveredPeriods)
                .where(eq(coveredPeriods.subscriptionId, f.payerId))
        ).toHaveLength(1);
        expect(activation).toEqual({ activated: false, terminal: true });
        const state = await agreementState(f);
        expect(statuses(state)).toEqual(ABANDONED);
        expect(state.mails.map((mail) => mail.template)).not.toContain(
            'billing.agreement-confirmed'
        );
        // HOS-3560: the money came in, so its charge is reported; no activation is.
        expect(facts.map((fact) => fact.kind)).toEqual(['CHARGE_CREDITED']);
    });
});

describe('activation against cancellation, on two connections', () => {
    it('the activation holds the locks: the cancel is refused and never calls the provider', async () => {
        // Arrange
        const { f, ports } = await pendingAttempt();
        const cancel = vi.spyOn(f.provider, 'cancel');
        let cancelling: Promise<unknown> | undefined;

        // Act
        await getDb().transaction(async (tx) => {
            await activateAgreementPayer(
                { subscriptionId: f.payerId, now: f.clock.now(), tx },
                ports
            );
            cancelling = cancelPendingAttempt(
                { subscriptionId: f.payerId, userId: f.userId },
                ports
            ).catch((error: unknown) => error);
            await waitForLockWaiters();
        });

        // Assert
        expect(await cancelling).toMatchObject({ reason: 'COMMITMENT_TAKEN' });
        expect(statuses(await agreementState(f))).toEqual(Array(5).fill('ACTIVE'));
        expect(cancel).not.toHaveBeenCalled();
        expect(await decisionsOf(f.payerId)).toEqual([]);
    });

    it('the cancel holds the payer: the activation is a no-op', async () => {
        // Arrange
        const { f, ports, facts } = await pendingAttempt();
        let activating: ReturnType<typeof activateAgreementPayer> | undefined;

        // Act
        await getDb().transaction(async (tx) => {
            await abandonPendingAgreementPayer({
                tx,
                payer: { id: f.payerId },
                onMismatch: 'MARK',
                now: f.clock.now()
            });
            activating = activateAgreementPayer(
                { subscriptionId: f.payerId, now: f.clock.now() },
                ports
            );
            await waitForLockWaiters();
        });

        // Assert
        expect(await activating).toEqual({ activated: false, terminal: true });
        const state = await agreementState(f);
        expect(statuses(state)).toEqual(ABANDONED);
        expect(state.mails).toEqual([]);
        expect(facts).toEqual([]);
    });
});

describe('what the customer cannot cancel this way', () => {
    it('a MANUAL payer has no creation key: PREVIOUS_ATTEMPT_IN_PROGRESS', async () => {
        const f = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, state: 'PENDING', paymentMethod: 'MANUAL' })
        );
        const ports = {
            provider: f.provider,
            clock: { now: () => new Date() },
            beforeCancelNotice: { beforeCancel: vi.fn() }
        };
        await expect(
            cancelPendingAttempt({ subscriptionId: f.payerId, userId: f.userId }, ports)
        ).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        expect((await agreementState(f)).payer.status).toBe('PENDING_AUTHORIZATION');
    });

    it('a child stays refused and untouched', async () => {
        const { f, ports } = await pendingAttempt();
        await expect(
            cancelPendingAttempt({ subscriptionId: f.childIds[0] ?? '', userId: f.userId }, ports)
        ).rejects.toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER'
        });
        expect(statuses(await agreementState(f))).toEqual(UNTOUCHED);
    });
});

describe('abandonPendingAgreementPayer', () => {
    it.each(['ACTIVE', 'ABANDONED'] as const)('throws on a payer already %s', async (state) => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state });
            await expect(
                abandonPendingAgreementPayer({
                    tx,
                    payer: { id: f.payerId },
                    onMismatch: 'MARK',
                    now: new Date()
                })
            ).rejects.toThrow('no longer pending');
        });
    });

    it('never writes a row that is not an agreement payer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'PENDING' });
            await expect(
                abandonPendingAgreementPayer({
                    tx,
                    payer: { id: f.childIds[0] ?? '' },
                    onMismatch: 'MARK',
                    now: new Date()
                })
            ).rejects.toThrow('no longer pending');
        });
    });

    it('FORCE repairs a drifted child that MARK only marks', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'PENDING' });
            const childId = f.childIds[0] ?? '';
            await driftChild({ tx, childId, status: 'ACTIVE' });
            const result = await abandonPendingAgreementPayer({
                tx,
                payer: { id: f.payerId },
                onMismatch: 'FORCE',
                actorId: f.userId,
                now: new Date()
            });
            expect(result.forcedChildIds).toEqual([childId]);
        });
    });

    it('closes the open installment of a MANUAL payer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'PENDING', paymentMethod: 'MANUAL' });
            const now = new Date();
            await tx.insert(manualPayments).values({
                subscriptionId: f.payerId,
                status: 'AWAITING',
                periodStart: now
            });
            await abandonPendingAgreementPayer({
                tx,
                payer: { id: f.payerId },
                onMismatch: 'MARK',
                now
            });
            const [installment] = await tx
                .select()
                .from(manualPayments)
                .where(eq(manualPayments.subscriptionId, f.payerId));
            expect(installment?.status).toBe('DECLARED_UNPAID');
        });
    });
});
