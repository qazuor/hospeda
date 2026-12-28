// HOS-3561 (A2.26): a CARD agreement enters grace (S4, S44) and leaves it (S5, S45).
import { emailOutboxModel, eq, getDb, payments, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { recordChargeFact } from '../../../src/services/billing/payment/record-charge-fact.service.js';
import { enterGraceOnRejectedCharge } from '../../../src/services/billing/subscription/enter-grace.service.js';
import { reactivateFromGrace } from '../../../src/services/billing/subscription/exit-grace.service.js';
import { driftChild, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.js';
import {
    agreementState,
    linkedAgreement,
    rejectedCycle,
    retireAgreements,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';

const DAY_MS = 86_400_000;

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const statuses = (state: Awaited<ReturnType<typeof agreementState>>) => [
    state.payer.status,
    ...state.children.map((child) => child.status)
];
const clocksOf = (row: { graceStartedAt: Date | null; graceEndsAt: Date | null }) => ({
    graceStartedAt: row.graceStartedAt,
    graceEndsAt: row.graceEndsAt
});
const graceMails = (state: Awaited<ReturnType<typeof agreementState>>) =>
    state.mails.filter((mail) => mail.template === 'billing.grace-started');

describe('AC-6.1 S4 on a CARD agreement', () => {
    it('uses the days of the version and gives the children the same clock', async () => {
        // Arrange: 23:00 of an Argentine day, already the next day in UTC.
        const start = new Date('2026-11-01T02:00:00.000Z');
        const { f, facts, coverage, notice } = await rejectedCycle({ start });
        const startedAt = f.clock.now();

        // Act
        const result = await notice();

        // Assert
        expect(result).toMatchObject({ outcome: 'GRACE', grace: { outcome: 'GRACE_STARTED' } });
        const state = await agreementState(f);
        expect(statuses(state)).toEqual(Array(4).fill('GRACE_PERIOD'));
        const clock = {
            graceStartedAt: startedAt,
            graceEndsAt: new Date('2026-12-11T02:00:00.000Z')
        };
        for (const row of [state.payer, ...state.children]) expect(clocksOf(row)).toEqual(clock);
        expect([state.version, state.agreement]).toEqual(['ACTIVE', 'ACTIVE']);
        expect(state.marks).toEqual([]);
        // Grace keeps the coverage: no loss, no event.
        expect(state.losses).toEqual([]);
        expect(coverage).toEqual([]);
        // AC-16.3: one mail that names the agreement.
        expect(graceMails(state).map((mail) => mail.payload)).toEqual([
            {
                subscriptionId: f.payerId,
                graceEndsAt: '2026-12-11T02:00:00.000Z',
                locale: 'es',
                agreement: expect.objectContaining({
                    tradeName: 'Integration agreement',
                    items: ['Integration benefit']
                }),
                accountUnclaimed: false
            }
        ]);
        // AC-11.1 and AC-11.6: one fact per act, on the payer (the rejection is HOS-3555's).
        expect(facts).toEqual([
            {
                kind: 'GRACE_STARTED',
                userId: f.userId,
                subscriptionId: f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.arrayContaining(['accommodation', 'partner', 'venue']),
                lineCount: 3,
                actorKind: 'SYSTEM',
                occurredAt: startedAt,
                ...clock,
                daysOfGrace: 9
            },
            {
                kind: 'CHARGE_REJECTED',
                userId: f.userId,
                subscriptionId: f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.arrayContaining(['accommodation', 'partner', 'venue']),
                lineCount: 3,
                actorKind: 'SYSTEM',
                occurredAt: expect.any(Date),
                paymentId: expect.any(String),
                amountMinor: 1500,
                currency: 'ARS',
                isFirstCharge: false,
                nextState: 'GRACE_PERIOD',
                hasRetryWindow: true
            }
        ]);
        for (const fact of facts) expect(Object.keys(fact)).not.toContain('vertical');
    });

    it('a repeated notice changes nothing', async () => {
        const { f, facts, notice } = await rejectedCycle();
        await notice();
        const before = await agreementState(f);
        f.clock.advance({ ms: 60_000 });
        expect(await notice()).toMatchObject({ grace: { outcome: 'ALREADY_IN_GRACE' } });
        expect(await agreementState(f)).toEqual(before);
        expect(facts.map((fact) => fact.kind)).toEqual(['GRACE_STARTED', 'CHARGE_REJECTED']);
    });

    it('a payer without a credited payment does not enter grace', async () => {
        const { f, facts, chargeId, ports } = await rejectedCycle({ paid: false });
        expect(await enterGraceOnRejectedCharge({ chargeId }, ports)).toEqual({
            outcome: 'NOT_APPLICABLE',
            reason: 'NO_CREDITED_PAYMENT'
        });
        const state = await agreementState(f);
        expect(statuses(state)).toEqual(Array(4).fill('ACTIVE'));
        expect(state.mails).toEqual([]);
        expect(facts).toEqual([]);
    });

    it('a MANUAL payer has no provider link, so no rejected charge can reach S4', async () => {
        await expect(linkedAgreement({ paymentMethod: 'MANUAL' })).rejects.toMatchObject({
            cause: { message: 'agreement child and MANUAL payer cannot have a provider link' }
        });
    });

    it('a mail that cannot be queued rolls payer and children back', async () => {
        const { f, facts, notice } = await rejectedCycle();
        const enqueue = vi
            .spyOn(emailOutboxModel, 'enqueue')
            .mockRejectedValueOnce(new Error('outbox down'));
        await expect(notice()).rejects.toThrow('outbox down');
        enqueue.mockRestore();
        expect(statuses(await agreementState(f))).toEqual(Array(4).fill('ACTIVE'));
        expect(facts).toEqual([]);
    });

    it('a drifted child is marked and the others follow', async () => {
        // Arrange
        const { f, notice } = await rejectedCycle();
        const drifted = f.childIds[1] ?? '';
        await getServiceTestDb().transaction((tx) =>
            driftChild({ tx, childId: drifted, status: 'SUSPENDED' })
        );

        // Act
        await notice();

        // Assert
        const state = await agreementState(f);
        expect(state.payer.status).toBe('GRACE_PERIOD');
        for (const child of state.children)
            expect(child.status).toBe(child.id === drifted ? 'SUSPENDED' : 'GRACE_PERIOD');
        expect(
            state.marks.map(({ reason, subscriptionId }) => ({ reason, subscriptionId }))
        ).toEqual([{ reason: 'HIJA_DE_ACUERDO_DESALINEADA', subscriptionId: drifted }]);
    });
});

describe('AC-6.1 S5 on a CARD agreement', () => {
    it('the credited retry returns payer and children to ACTIVE, once', async () => {
        // Arrange
        const { f, facts, coverage, notice, approveRetry } = await rejectedCycle({
            approveOnAttempt: 2
        });
        await notice();
        facts.length = 0;
        approveRetry();

        // Act
        const result = await notice();
        const repeated = await notice();

        // Assert
        expect(result).toMatchObject({ outcome: 'CREDITED', exit: { outcome: 'REACTIVATED' } });
        expect(repeated).not.toMatchObject({ exit: { outcome: 'REACTIVATED' } });
        const state = await agreementState(f);
        expect(statuses(state)).toEqual(Array(4).fill('ACTIVE'));
        for (const row of [state.payer, ...state.children])
            expect(clocksOf(row)).toEqual({ graceStartedAt: null, graceEndsAt: null });
        expect(state.losses).toEqual([]);
        expect(coverage).toEqual([]);
        const [payment] = await getServiceTestDb()
            .select()
            .from(payments)
            .where(eq(payments.subscriptionId, f.payerId))
            .orderBy(payments.factAt)
            .offset(1);
        const recovered = facts.filter((fact) => fact.kind === 'RECOVERED');
        expect(recovered).toEqual([
            {
                kind: 'RECOVERED',
                userId: f.userId,
                subscriptionId: f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.arrayContaining(['accommodation', 'partner', 'venue']),
                lineCount: 3,
                actorKind: 'SYSTEM',
                occurredAt: f.clock.now(),
                recoveredFrom: 'GRACE_PERIOD',
                paymentId: payment?.id
            }
        ]);
        expect(Object.keys(recovered[0] ?? {})).not.toContain('vertical');
    });

    it('a late notice of the first payment does not leave grace', async () => {
        const { f, ports, notice } = await rejectedCycle();
        await notice();
        const [first] = await getServiceTestDb()
            .select()
            .from(payments)
            .where(eq(payments.subscriptionId, f.payerId))
            .orderBy(payments.factAt)
            .limit(1);
        await recordChargeFact({ chargeId: first?.providerFactId ?? '' }, ports);
        expect(statuses(await agreementState(f))).toEqual(Array(4).fill('GRACE_PERIOD'));
    });

    it('reactivateFromGrace takes the children back in the same transaction', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'GRACE', paymentMethod: 'MANUAL' });
            expect(
                await reactivateFromGrace({ subscriptionId: f.payerId, now: new Date(), tx })
            ).toBe(true);
            const rows = await tx
                .select({ status: subscriptions.status, graceEndsAt: subscriptions.graceEndsAt })
                .from(subscriptions)
                .where(eq(subscriptions.userId, f.userId));
            expect(rows).toEqual(Array(2).fill({ status: 'ACTIVE', graceEndsAt: null }));
        });
    });
});

describe('grace against a credited payment, on two connections', () => {
    it('the credit commits first: the rejected notice finds the period paid', async () => {
        // Arrange: S4 read "rejected"; the retry is credited before it gets the payer row.
        const { f, chargeId, ports, facts } = await rejectedCycle({
            approveOnAttempt: 2
        });
        let entering: ReturnType<typeof enterGraceOnRejectedCharge> | undefined;

        // Act
        await getDb().transaction(async (tx) => {
            await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, f.payerId))
                .for('update');
            entering = enterGraceOnRejectedCharge({ chargeId }, ports);
            await waitForLockWaiters();
            const [first] = await tx
                .select()
                .from(payments)
                .where(eq(payments.subscriptionId, f.payerId))
                .limit(1);
            if (!first) throw new Error('First payment missing');
            const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...columns } = first;
            await tx.insert(payments).values({
                ...columns,
                providerFactId: crypto.randomUUID(),
                factAt: f.clock.now()
            });
        });

        // Assert
        expect(await entering).toEqual({
            outcome: 'NOT_APPLICABLE',
            reason: 'NOT_CURRENT_PERIOD'
        });
        expect(statuses(await agreementState(f))).toEqual(Array(4).fill('ACTIVE'));
        expect(facts).toEqual([]);
    });

    it('the grace commits first: the waiting credit takes the agreement out of it', async () => {
        // Arrange
        const { f, facts, notice, approveRetry } = await rejectedCycle({ approveOnAttempt: 2 });
        const { propagatePayerTransition } = await import(
            '../../../src/services/billing/agreement/propagate-payer-transition.js'
        );
        const graceStartedAt = f.clock.now();
        const graceEndsAt = new Date(graceStartedAt.getTime() + 9 * DAY_MS);
        approveRetry();
        let crediting: ReturnType<typeof notice> | undefined;

        // Act: the credit started while the payer was still ACTIVE.
        await getDb().transaction(async (tx) => {
            await tx
                .update(subscriptions)
                .set({ status: 'GRACE_PERIOD', graceStartedAt, graceEndsAt })
                .where(eq(subscriptions.id, f.payerId));
            await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'ACTIVE',
                transition: { kind: 'GRACE_ENTERED', graceStartedAt, graceEndsAt },
                now: graceStartedAt,
                onMismatch: 'MARK'
            });
            crediting = notice();
            await waitForLockWaiters();
        });

        // Assert
        expect(await crediting).toMatchObject({
            outcome: 'CREDITED',
            exit: { outcome: 'REACTIVATED' }
        });
        expect(statuses(await agreementState(f))).toEqual(Array(4).fill('ACTIVE'));
        expect(facts.filter((fact) => fact.kind === 'RECOVERED')).toHaveLength(1);
    });

    it('two rejected notices at once open one grace: one mail, one fact', async () => {
        const { f, facts, notice } = await rejectedCycle();
        await Promise.all([notice(), notice()]);
        const state = await agreementState(f);
        expect(statuses(state)).toEqual(Array(4).fill('GRACE_PERIOD'));
        expect(graceMails(state)).toHaveLength(1);
        expect(facts.filter((fact) => fact.kind === 'GRACE_STARTED')).toHaveLength(1);
    });
});
