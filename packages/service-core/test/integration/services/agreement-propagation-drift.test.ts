import { coverageLosses, eq, inArray, reconciliationMarks, subscriptions } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.ts';
import { propagatePayerTransition } from '../../../src/services/billing/agreement/propagate-payer-transition.ts';
import { openReconciliationMark } from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service.ts';
import { driftChild, agreementFixtureNow as now, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';

afterAll(closeServiceTestPool);
const lines = [
    { vertical: 'venue' },
    { vertical: 'experience' },
    { vertical: 'accommodation' }
] as const;

describe('previous payer and child states (H2/H3)', () => {
    it('uses the actual previous SUSPENDED payer state to distinguish aligned and covered drifted children', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'SUSPENDED',
                lines: [{ vertical: 'venue' }, { vertical: 'experience' }]
            });
            const [driftedId] = f.childIds;
            if (!driftedId) throw new Error('Missing child');
            await driftChild({ tx, childId: driftedId, status: 'ACTIVE' });
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            await tx
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(eq(subscriptions.id, f.payerId));
            const result = await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'SUSPENDED',
                transition: { kind: 'CANCELLED', cause: 'STAFF_CANCELLED', scopeLock },
                now,
                onMismatch: 'FORCE',
                actorId: f.userId
            });
            expect(result.forcedChildIds).toEqual([driftedId]);
            expect([...result.changedVerticals].sort()).toEqual(['experience', 'venue']);
            const marks = await tx
                .select()
                .from(reconciliationMarks)
                .where(inArray(reconciliationMarks.subscriptionId, f.childIds));
            expect(marks).toHaveLength(1);
            expect(marks[0]).toMatchObject({
                subscriptionId: driftedId,
                liftedAt: now,
                liftedBy: f.userId
            });
            const losses = await tx
                .select()
                .from(coverageLosses)
                .where(eq(coverageLosses.userId, f.userId));
            expect(losses.map((loss) => loss.vertical).sort()).toEqual(['experience', 'venue']);
        });
    });
    it.each([
        'CHARGE_DECLINED',
        'CANCELLED',
        'ABANDONED'
    ] as const)('records no coverage loss or notice for pending children reaching %s', async (kind) => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'PENDING', lines });
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            await tx
                .update(subscriptions)
                .set({ status: kind })
                .where(eq(subscriptions.id, f.payerId));
            const result = await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'PENDING_AUTHORIZATION',
                transition:
                    kind === 'CANCELLED'
                        ? { kind, cause: 'CUSTOMER_CANCELLED', scopeLock }
                        : { kind, scopeLock },
                now,
                onMismatch: 'MARK'
            });
            expect(result.changedVerticals).toEqual([]);
            expect(
                await tx.select().from(coverageLosses).where(eq(coverageLosses.userId, f.userId))
            ).toEqual([]);
            const children = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.payerSubscriptionId, f.payerId));
            expect(children.map((child) => child.status)).toEqual([kind, kind, kind]);
        });
    });

    it('records first-charge decline loss only for children that were covered, even under a pending payer', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'PENDING', lines });
            const coveredId = f.childIds[0];
            if (!coveredId) throw new Error('Missing child');
            await driftChild({ tx, childId: coveredId, status: 'ACTIVE' });
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            const result = await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'PENDING_AUTHORIZATION',
                transition: { kind: 'CHARGE_DECLINED', scopeLock },
                now,
                onMismatch: 'MARK'
            });
            expect(result.changedVerticals).toEqual(['venue']);
            const losses = await tx
                .select()
                .from(coverageLosses)
                .where(eq(coverageLosses.userId, f.userId));
            expect(losses).toHaveLength(1);
            expect(losses[0]).toMatchObject({ vertical: 'venue', lostAt: now });
        });
    });

    it('advances the coverage-loss clock when a suspended child becomes cancelled', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'SUSPENDED' });
            const earlier = new Date(now.getTime() - 86_400_000);
            await tx
                .insert(coverageLosses)
                .values({ userId: f.userId, vertical: 'venue', lostAt: earlier });
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            const result = await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'SUSPENDED',
                transition: { kind: 'CANCELLED', cause: 'ARREARS', scopeLock },
                now,
                onMismatch: 'MARK'
            });
            expect(result.changedVerticals).toEqual(['venue']);
            const losses = await tx
                .select()
                .from(coverageLosses)
                .where(eq(coverageLosses.userId, f.userId));
            expect(losses).toHaveLength(1);
            expect(losses[0]?.lostAt).toEqual(now);
        });
    });

    it.each([
        ['S51', 'STAFF_CANCELLED', false],
        ['S51', 'STAFF_CANCELLED', true],
        ['S36', 'REVOKED', false],
        ['S36', 'REVOKED', true]
    ] as const)('%s (%s) repairs drift and lifts MOT:25 (existing mark: %s)', async (_act, cause, existingMark) => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'ACTIVE', lines });
            const [driftedId, alignedId, terminalId] = f.childIds;
            if (!driftedId || !alignedId || !terminalId) throw new Error('Missing children');
            await driftChild({ tx, childId: driftedId, status: 'SUSPENDED' });
            await driftChild({ tx, childId: terminalId, status: 'ABANDONED' });
            const priorMark = existingMark
                ? (
                      await openReconciliationMark({
                          tx,
                          subject: { kind: 'SUBSCRIPTION', subscriptionId: driftedId },
                          reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                          actor: { type: 'job' },
                          correlationId: crypto.randomUUID()
                      })
                  ).mark
                : null;
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            await tx
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(eq(subscriptions.id, f.payerId));
            const result = await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'ACTIVE',
                transition: { kind: 'CANCELLED', cause, scopeLock },
                now,
                onMismatch: 'FORCE',
                actorId: f.userId
            });
            expect(result.forcedChildIds).toEqual([driftedId]);
            expect(result.mismatchedChildIds).toEqual([driftedId]);
            expect([...result.changedVerticals].sort()).toEqual(['experience', 'venue']);
            const marks = await tx
                .select()
                .from(reconciliationMarks)
                .where(inArray(reconciliationMarks.subscriptionId, f.childIds));
            expect(marks).toHaveLength(1);
            expect(marks[0]).toMatchObject({
                subscriptionId: driftedId,
                reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                liftedAt: now,
                liftedBy: f.userId
            });
            if (priorMark) expect(marks[0]?.id).toBe(priorMark.id);
            const children = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.payerSubscriptionId, f.payerId));
            expect(children.find((child) => child.id === driftedId)?.status).toBe('CANCELLED');
            expect(children.find((child) => child.id === alignedId)?.status).toBe('CANCELLED');
            expect(children.find((child) => child.id === terminalId)?.status).toBe('ABANDONED');
            const repeat = await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'ACTIVE',
                transition: { kind: 'CANCELLED', cause, scopeLock },
                now,
                onMismatch: 'FORCE',
                actorId: f.userId
            });
            expect(repeat.forcedChildIds).toEqual([]);
            expect(
                await tx
                    .select()
                    .from(reconciliationMarks)
                    .where(inArray(reconciliationMarks.subscriptionId, f.childIds))
            ).toHaveLength(1);
        });
    });
});
