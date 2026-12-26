import {
    agreementModel,
    agreements,
    agreementVersions,
    coverageLosses,
    domainEventModel,
    eq,
    reconciliationMarks,
    SYSTEM_USER_ID,
    subscriptions,
    users
} from '@repo/db';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.ts';
import { propagatePayerTransition } from '../../../src/services/billing/agreement/propagate-payer-transition.ts';
import { openReconciliationMark } from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service.ts';
import { driftChild, agreementFixtureNow as now, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';

afterAll(closeServiceTestPool);

describe('AG4 and terminal FORCE', () => {
    it.each([
        'CANCELLED',
        'CHARGE_DECLINED'
    ] as const)('ends ACTIVE on %s, fails APPLYING and lifts MOT:27 with the system actor', async (kind) => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx });
            await tx
                .insert(users)
                .values({
                    id: SYSTEM_USER_ID,
                    slug: 'system-agreement-test',
                    email: 'system-agreement@example.test',
                    isSystemAccount: true
                })
                .onConflictDoNothing();
            const applyingId = crypto.randomUUID();
            await tx.insert(agreementVersions).values({
                id: applyingId,
                agreementId: f.agreementId,
                versionNumber: 2,
                paymentMethod: 'CARD',
                amountMinor: 1500,
                cycle: 'monthly',
                graceDays: 7,
                changeKind: 'DECREASE',
                status: 'APPLYING',
                createdBy: f.userId
            });
            const { mark } = await openReconciliationMark({
                tx,
                subject: { kind: 'SUBSCRIPTION', subscriptionId: f.payerId },
                reason: 'VERSION_DE_ACUERDO_SIN_APLICAR',
                actor: { type: 'job' },
                correlationId: crypto.randomUUID()
            });
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            await tx
                .update(subscriptions)
                .set({ status: kind })
                .where(eq(subscriptions.id, f.payerId));
            await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'ACTIVE',
                transition:
                    kind === 'CANCELLED'
                        ? { kind, cause: 'REVOKED', scopeLock }
                        : { kind, scopeLock },
                now,
                onMismatch: 'MARK'
            });
            const [agreement] = await tx
                .select()
                .from(agreements)
                .where(eq(agreements.id, f.agreementId));
            expect(agreement).toMatchObject({
                status: 'ENDED',
                endReason: kind === 'CANCELLED' ? 'REVOKED' : 'FIRST_CHARGE_DECLINED',
                endedAt: now
            });
            const versions = await tx
                .select()
                .from(agreementVersions)
                .where(eq(agreementVersions.agreementId, f.agreementId));
            expect(versions.find((v) => v.id === f.versionId)).toMatchObject({
                status: 'ENDED',
                closedAt: now,
                activatedAt: now
            });
            expect(versions.find((v) => v.id === applyingId)).toMatchObject({
                status: 'FAILED',
                closedAt: now
            });
            const events = await domainEventModel.findByEntity({
                tx,
                entityType: 'agreement_version',
                entityId: applyingId
            });
            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({
                eventType: 'agreement_version.failed',
                actorId: SYSTEM_USER_ID,
                actorType: 'job'
            });
            const [lifted] = await tx
                .select()
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.id, mark.id));
            expect(lifted).toMatchObject({ liftedAt: now, liftedBy: SYSTEM_USER_ID });
        });
    });

    it('does not end an offered agreement or run AG4 for abandonment', async () => {
        for (const kind of ['CHARGE_DECLINED', 'ABANDONED'] as const) {
            await withServiceTestTransaction(async (tx) => {
                const f = await seedAgreement({ tx, state: 'PENDING' });
                const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
                await propagatePayerTransition({
                    tx,
                    payerSubscriptionId: f.payerId,
                    payerPreviousStatus: 'PENDING_AUTHORIZATION',
                    transition: { kind, scopeLock },
                    now,
                    onMismatch: 'MARK'
                });
                const [agreement] = await tx
                    .select()
                    .from(agreements)
                    .where(eq(agreements.id, f.agreementId));
                expect(agreement?.status).toBe('OFFERED');
            });
        }
    });

    it.each([
        false,
        true
    ])('forces live abandonment drift, opens/lifts MOT:25 and preserves terminal children (existing mark: %s)', async (existingMark) => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({
                tx,
                state: 'PENDING',
                lines: [
                    { vertical: 'venue' },
                    { vertical: 'experience' },
                    { vertical: 'accommodation' }
                ]
            });
            const [liveId, terminalId, pendingId] = f.childIds;
            if (!liveId || !terminalId || !pendingId) throw new Error('Missing children');
            await driftChild({ tx, childId: liveId, status: 'ACTIVE' });
            await driftChild({ tx, childId: terminalId, status: 'CHARGE_DECLINED' });
            const priorMark = existingMark
                ? (
                      await openReconciliationMark({
                          tx,
                          subject: { kind: 'SUBSCRIPTION', subscriptionId: liveId },
                          reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                          actor: { type: 'job' },
                          correlationId: crypto.randomUUID()
                      })
                  ).mark
                : null;
            const result = await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'PENDING_AUTHORIZATION',
                transition: { kind: 'ABANDONED' },
                now,
                onMismatch: 'FORCE',
                actorId: f.userId
            });
            expect(result.forcedChildIds).toEqual([liveId]);
            expect(result.mismatchedChildIds).toEqual([liveId]);
            const children = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.payerSubscriptionId, f.payerId));
            expect(children.find((c) => c.id === liveId)?.status).toBe('CANCELLED');
            expect(children.find((c) => c.id === terminalId)?.status).toBe('CHARGE_DECLINED');
            expect(children.find((c) => c.id === pendingId)?.status).toBe('ABANDONED');
            const [lifted] = await tx
                .select()
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.subscriptionId, liveId));
            expect(lifted).toMatchObject({ liftedAt: now, liftedBy: f.userId });
            if (priorMark) expect(lifted?.id).toBe(priorMark.id);
            const events = await domainEventModel.findByEntity({
                tx,
                entityType: 'subscription',
                entityId: liveId
            });
            const opened = events.filter(
                (event) => event.eventType === 'reconciliation.mark_opened'
            );
            expect(opened).toHaveLength(existingMark ? 2 : 1);
            const losses = await tx
                .select()
                .from(coverageLosses)
                .where(eq(coverageLosses.userId, f.userId));
            expect(losses.map((loss) => loss.vertical)).toEqual(['venue']);
        });
    });

    it('rejects foreign scope proofs and invalid FORCE combinations before writing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx });
            const other = await seedAgreement({ tx });
            const scopeLock = await lockAgreementScope({ tx, agreementId: other.agreementId });
            const write = vi.spyOn(tx, 'update');
            try {
                await expect(
                    propagatePayerTransition({
                        tx,
                        payerSubscriptionId: f.payerId,
                        payerPreviousStatus: 'ACTIVE',
                        transition: { kind: 'CANCELLED', cause: 'REVOKED', scopeLock },
                        now,
                        onMismatch: 'MARK'
                    })
                ).rejects.toThrow('does not match');
                await expect(
                    propagatePayerTransition({
                        tx,
                        payerSubscriptionId: f.payerId,
                        payerPreviousStatus: 'ACTIVE',
                        transition: { kind: 'ABANDONED' },
                        now,
                        onMismatch: 'FORCE'
                    })
                ).rejects.toThrow('actorId');
                await expect(
                    propagatePayerTransition({
                        tx,
                        payerSubscriptionId: f.payerId,
                        payerPreviousStatus: 'ACTIVE',
                        transition: { kind: 'ACTIVATED' },
                        now,
                        onMismatch: 'FORCE',
                        actorId: f.userId
                    })
                ).rejects.toThrow('terminal');
                expect(write).not.toHaveBeenCalled();
            } finally {
                write.mockRestore();
            }
        });
    });

    it.each([
        'transitionVersion',
        'transitionAgreement'
    ] as const)('rolls children back when %s affects zero rows', async (method) => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx });
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            const spy = vi.spyOn(agreementModel, method).mockResolvedValue(false);
            try {
                await expect(
                    tx.transaction(async (sp) =>
                        propagatePayerTransition({
                            tx: sp,
                            payerSubscriptionId: f.payerId,
                            payerPreviousStatus: 'ACTIVE',
                            transition: { kind: 'CANCELLED', cause: 'REVOKED', scopeLock },
                            now,
                            onMismatch: 'MARK'
                        })
                    )
                ).rejects.toThrow('during AG4');
            } finally {
                spy.mockRestore();
            }
            const children = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.payerSubscriptionId, f.payerId));
            expect(children.every((child) => child.status === 'ACTIVE')).toBe(true);
        });
    });
});
