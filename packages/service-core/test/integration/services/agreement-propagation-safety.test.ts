import {
    agreements,
    agreementVersions,
    type DrizzleClient,
    domainEventModel,
    eq,
    reconciliationMarks,
    SYSTEM_USER_ID,
    users
} from '@repo/db';
import { registerCaptureHook, unregisterCaptureHook } from '@repo/logger';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.ts';
import { propagatePayerTransition } from '../../../src/services/billing/agreement/propagate-payer-transition.ts';
import { openReconciliationMark } from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service.ts';
import { driftChild, agreementFixtureNow as now, seedAgreement } from './agreement-fixtures.ts';
import {
    closeServiceTestPool,
    getServiceTestDb,
    getServiceTestPool,
    withServiceTestTransaction
} from './helpers.ts';

afterAll(closeServiceTestPool);
afterEach(unregisterCaptureHook);

async function seedApplying(tx: DrizzleClient) {
    const f = await seedAgreement({ tx });
    await tx
        .insert(users)
        .values({
            id: SYSTEM_USER_ID,
            slug: 'agreement-safety-system',
            email: 'agreement-safety-system@example.test',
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
    return { ...f, applyingId, mark, scopeLock };
}

describe('agreement mutation-resistant invariants (H5)', () => {
    it.each([
        'CUSTOMER_CANCELLED',
        'STAFF_CANCELLED',
        'ARREARS',
        'CHARGEBACK',
        'PROVIDER_CANCELLED',
        'REVOKED'
    ] as const)('preserves cancellation cause %s as agreement end_reason', async (cause) => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx });
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'ACTIVE',
                transition: { kind: 'CANCELLED', cause, scopeLock },
                now,
                onMismatch: 'MARK'
            });
            const [agreement] = await tx
                .select()
                .from(agreements)
                .where(eq(agreements.id, f.agreementId));
            expect(agreement).toMatchObject({ status: 'ENDED', endReason: cause });
        });
    });

    it('dispatches drift to the real error capture port used by Sentry', async () => {
        const capture = vi.fn();
        registerCaptureHook(capture);
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx, state: 'PENDING' });
            const childId = f.childIds[0];
            if (!childId) throw new Error('Missing child');
            await driftChild({ tx, childId, status: 'SUSPENDED' });
            await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'PENDING_AUTHORIZATION',
                transition: { kind: 'ACTIVATED' },
                now,
                onMismatch: 'MARK'
            });
            expect(capture).toHaveBeenCalledWith(
                expect.objectContaining({
                    error: expect.any(Error),
                    childId,
                    payerSubscriptionId: f.payerId
                }),
                expect.objectContaining({ label: 'Agreement propagation marked child drift' })
            );
        });
    });

    it('holds FOR UPDATE on already-target children even when no UPDATE can hide its absence', async () => {
        const f = await getServiceTestDb().transaction((tx) =>
            seedAgreement({
                tx,
                state: 'ACTIVE',
                lines: [{ vertical: 'venue' }, { vertical: 'experience' }]
            })
        );
        await withServiceTestTransaction(async (tx) => {
            const result = await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'PENDING_AUTHORIZATION',
                transition: { kind: 'ACTIVATED' },
                now,
                onMismatch: 'MARK'
            });
            expect(result.changedVerticals).toEqual([]);
            const observer = await getServiceTestPool().connect();
            try {
                await observer.query('BEGIN');
                for (const childId of f.childIds) {
                    await observer.query('SAVEPOINT child_lock_probe');
                    try {
                        await expect(
                            observer.query(
                                'SELECT id FROM subscription WHERE id = $1 FOR UPDATE NOWAIT',
                                [childId]
                            )
                        ).rejects.toMatchObject({ code: '55P03' });
                    } finally {
                        await observer.query('ROLLBACK TO SAVEPOINT child_lock_probe');
                    }
                }
            } finally {
                await observer.query('ROLLBACK');
                observer.release();
            }
        });
    });

    it('attributes AV7 to the staff actor rather than SYSTEM', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedApplying(tx);
            await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'ACTIVE',
                transition: { kind: 'CANCELLED', cause: 'STAFF_CANCELLED', scopeLock: f.scopeLock },
                now,
                onMismatch: 'FORCE',
                actorId: f.userId
            });
            const events = await domainEventModel.findByEntity({
                tx,
                entityType: 'agreement_version',
                entityId: f.applyingId
            });
            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({
                eventType: 'agreement_version.failed',
                actorId: f.userId,
                actorType: 'admin'
            });
        });
    });

    it('attributes the AG4 MOT:27 lift to the staff actor rather than SYSTEM', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedApplying(tx);
            await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'ACTIVE',
                transition: { kind: 'CANCELLED', cause: 'REVOKED', scopeLock: f.scopeLock },
                now,
                onMismatch: 'FORCE',
                actorId: f.userId
            });
            const [mark] = await tx
                .select()
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.id, f.mark.id));
            expect(mark).toMatchObject({ liftedAt: now, liftedBy: f.userId });
        });
    });

    it('does not run AG4 for a payer of a superseded version while another version is ACTIVE', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await seedAgreement({ tx });
            const currentId = crypto.randomUUID();
            await tx
                .update(agreementVersions)
                .set({ status: 'SUPERSEDED', closedAt: now })
                .where(eq(agreementVersions.id, f.versionId));
            await tx.insert(agreementVersions).values({
                id: currentId,
                agreementId: f.agreementId,
                versionNumber: 2,
                paymentMethod: 'CARD',
                amountMinor: 1500,
                cycle: 'monthly',
                graceDays: 7,
                changeKind: 'DECREASE',
                status: 'ACTIVE',
                activatedAt: now,
                createdBy: f.userId
            });
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'ACTIVE',
                transition: { kind: 'CANCELLED', cause: 'STAFF_CANCELLED', scopeLock },
                now,
                onMismatch: 'MARK'
            });
            const [agreement] = await tx
                .select()
                .from(agreements)
                .where(eq(agreements.id, f.agreementId));
            const [current] = await tx
                .select()
                .from(agreementVersions)
                .where(eq(agreementVersions.id, currentId));
            expect(agreement).toMatchObject({ status: 'ACTIVE', endReason: null });
            expect(current).toMatchObject({ status: 'ACTIVE', closedAt: null });
        });
    });
});
