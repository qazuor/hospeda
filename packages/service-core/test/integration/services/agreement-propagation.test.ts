import { coverageLosses, eq, reconciliationMarks, sql, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.ts';
import type { PayerTransition } from '../../../src/services/billing/agreement/payer-transition.ts';
import { propagatePayerTransition } from '../../../src/services/billing/agreement/propagate-payer-transition.ts';
import {
    type AgreementFixtureState,
    driftChild,
    agreementFixtureNow as now,
    seedAgreement
} from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';

afterAll(closeServiceTestPool);
const lines = [
    { vertical: 'venue' },
    { vertical: 'experience' },
    { vertical: 'accommodation' }
] as const;
const end = new Date('2027-02-01T03:00:00Z');
const cases: readonly [AgreementFixtureState, PayerTransition['kind'], string][] = [
    ['PENDING', 'ACTIVATED', 'ACTIVE'],
    ['PENDING', 'ABANDONED', 'ABANDONED'],
    ['ACTIVE', 'CHARGE_DECLINED', 'CHARGE_DECLINED'],
    ['ACTIVE', 'GRACE_ENTERED', 'GRACE_PERIOD'],
    ['GRACE', 'GRACE_EXITED', 'ACTIVE'],
    ['ACTIVE', 'SUSPENDED', 'SUSPENDED'],
    ['SUSPENDED', 'REACTIVATED', 'CANCEL_SCHEDULED'],
    ['ACTIVE', 'CANCEL_SCHEDULED', 'CANCEL_SCHEDULED'],
    ['ACTIVE', 'CANCELLED', 'CANCELLED'],
    ['SUSPENDED', 'CANCELLED', 'CANCELLED'],
    ['CANCEL_SCHEDULED', 'SERVICE_END_MOVED', 'CANCEL_SCHEDULED']
];

describe('agreement propagation S41-S50', () => {
    it.each(cases)('%s -> %s mirrors three children atomically', async (state, kind, status) => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state, lines });
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            const transition = {
                kind,
                scopeLock,
                cause: 'ARREARS',
                graceStartedAt: now,
                graceEndsAt: end,
                target: 'CANCEL_SCHEDULED',
                serviceEndsAt: end
            } as PayerTransition;
            const result = await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus:
                    state === 'PENDING'
                        ? 'PENDING_AUTHORIZATION'
                        : state === 'GRACE'
                          ? 'GRACE_PERIOD'
                          : state,
                transition,
                now,
                onMismatch: 'MARK'
            });
            const children = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.payerSubscriptionId, f.payerId));
            expect(children.map((child) => child.status)).toEqual([status, status, status]);
            expect(result.childIds).toEqual([...f.childIds].sort());
            expect(result.mismatchedChildIds).toEqual([]);
            expect([...result.changedVerticals].sort()).toEqual(
                kind === 'GRACE_ENTERED' || kind === 'GRACE_EXITED' || kind === 'ABANDONED'
                    ? []
                    : lines.map((line) => line.vertical).sort()
            );
            if (kind === 'GRACE_ENTERED')
                expect(
                    children.every(
                        (child) =>
                            child.graceStartedAt?.getTime() === now.getTime() &&
                            child.graceEndsAt?.getTime() === end.getTime()
                    )
                ).toBe(true);
            if (kind === 'GRACE_EXITED')
                expect(
                    children.every(
                        (child) => child.graceStartedAt === null && child.graceEndsAt === null
                    )
                ).toBe(true);
            if (status === 'CANCEL_SCHEDULED')
                expect(
                    children.every((child) => child.serviceEndsAt?.getTime() === end.getTime())
                ).toBe(true);
            const losses = await tx
                .select()
                .from(coverageLosses)
                .where(eq(coverageLosses.userId, f.userId));
            expect(losses.map((loss) => loss.vertical).sort()).toEqual(
                ['SUSPENDED', 'CANCELLED', 'CHARGE_DECLINED'].includes(kind)
                    ? lines.map((line) => line.vertical).sort()
                    : []
            );
            const repeat = await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus:
                    state === 'PENDING'
                        ? 'PENDING_AUTHORIZATION'
                        : state === 'GRACE'
                          ? 'GRACE_PERIOD'
                          : state,
                transition,
                now,
                onMismatch: 'MARK'
            });
            expect(repeat.changedVerticals).toEqual([]);
            expect(repeat.mismatchedChildIds).toEqual([]);
            const lossesAfterRepeat = await tx
                .select()
                .from(coverageLosses)
                .where(eq(coverageLosses.userId, f.userId));
            expect(lossesAfterRepeat).toHaveLength(losses.length);
        });
    });

    it('keeps drift and already-target rows untouched, but writes consistent siblings and MOT:25', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'PENDING', lines });
            const [driftedId, activeId] = f.childIds;
            if (!driftedId || !activeId) throw new Error('Missing children');
            await driftChild({ tx, childId: driftedId, status: 'SUSPENDED' });
            await driftChild({ tx, childId: activeId, status: 'ACTIVE' });
            const [before] = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, activeId));
            await tx
                .update(subscriptions)
                .set({ status: 'ACTIVE' })
                .where(eq(subscriptions.id, f.payerId));
            const result = await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'PENDING_AUTHORIZATION',
                transition: { kind: 'ACTIVATED' },
                now,
                onMismatch: 'MARK'
            });
            expect(result.mismatchedChildIds).toEqual([driftedId]);
            expect(result.changedVerticals).toEqual(['accommodation']);
            const [drifted] = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, driftedId));
            const [after] = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, activeId));
            expect(drifted?.status).toBe('SUSPENDED');
            expect(after).toEqual(before);
            const marks = await tx
                .select()
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.subscriptionId, driftedId));
            expect(marks).toHaveLength(1);
            expect(marks[0]).toMatchObject({
                reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                liftedAt: null
            });
        });
    });

    it('marks a zero-row child UPDATE without aborting the transaction', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'PENDING' });
            await tx.execute(
                sql`CREATE FUNCTION pg_temp.skip_agreement_child_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$`
            );
            await tx.execute(
                sql`CREATE TRIGGER test_skip_agreement_child BEFORE UPDATE ON subscription FOR EACH ROW WHEN (OLD.payment_method = 'AGREEMENT') EXECUTE FUNCTION pg_temp.skip_agreement_child_update()`
            );
            const result = await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'PENDING_AUTHORIZATION',
                transition: { kind: 'ACTIVATED' },
                now,
                onMismatch: 'MARK'
            });
            expect(result.mismatchedChildIds).toEqual(f.childIds);
            expect(result.changedVerticals).toEqual([]);
            const [mark] = await tx
                .select()
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.subscriptionId, f.childIds[0] ?? ''));
            expect(mark?.reason).toBe('HIJA_DE_ACUERDO_DESALINEADA');
        });
    });
});
