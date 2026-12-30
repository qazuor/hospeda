import {
    agreementModel,
    agreementVersions,
    type DrizzleClient,
    domainEventModel,
    emailOutbox,
    eq,
    reconciliationMarks,
    SYSTEM_USER_ID,
    subscriptions,
    users
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.ts';
import { AgreementVersionRaceError } from '../../../src/services/billing/agreement/agreement-version-race-error.ts';
import { failAgreementVersionInTx } from '../../../src/services/billing/agreement/fail-agreement-version.ts';
import { promoteAgreementVersionInTx } from '../../../src/services/billing/agreement/promote-agreement-version.ts';
import { openReconciliationMark } from '../../../src/services/billing/reconciliation/open-reconciliation-mark.service.ts';
import { agreementFixtureNow as now, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.ts';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());

async function fixture(tx: DrizzleClient, openMark = true) {
    const f = await seedAgreement({ tx, amountMinor: 9000 });
    await tx
        .insert(users)
        .values({
            id: SYSTEM_USER_ID,
            slug: 'system-version-test',
            email: 'system-version@example.test',
            isSystemAccount: true
        })
        .onConflictDoNothing();
    const applyingVersionId = crypto.randomUUID();
    await tx.insert(agreementVersions).values({
        id: applyingVersionId,
        agreementId: f.agreementId,
        versionNumber: 2,
        paymentMethod: 'CARD',
        amountMinor: 6000,
        cycle: 'monthly',
        graceDays: 7,
        changeKind: 'DECREASE',
        status: 'APPLYING',
        createdBy: f.userId
    });
    if (openMark)
        await openReconciliationMark({
            tx,
            subject: { kind: 'SUBSCRIPTION', subscriptionId: f.payerId },
            reason: 'VERSION_DE_ACUERDO_SIN_APLICAR',
            actor: { type: 'job' },
            correlationId: crypto.randomUUID()
        });
    return { ...f, applyingVersionId };
}

describe('A4.5 atomic version transitions', () => {
    it.each([
        'admin',
        'job'
    ] as const)('promotes AV5 before AV4 and lifts the mark as %s', async (type) => {
        await withServiceTestTransaction(async (tx) => {
            const f = await fixture(tx);
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            await promoteAgreementVersionInTx({
                tx,
                scopeLock,
                payerId: f.payerId,
                activeVersionId: f.versionId,
                applyingVersionId: f.applyingVersionId,
                fromChargeAt: now,
                actor: { type, id: f.userId },
                now
            });
            const versions = await agreementModel.findVersions({ tx, agreementId: f.agreementId });
            expect(versions.find((v) => v.id === f.versionId)).toMatchObject({
                status: 'SUPERSEDED',
                closedAt: now
            });
            expect(versions.find((v) => v.id === f.applyingVersionId)).toMatchObject({
                status: 'ACTIVE',
                activatedAt: now
            });
            const [payer] = await tx
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.id, f.payerId));
            expect(payer?.agreementVersionId).toBe(f.applyingVersionId);
            const mails = await tx
                .select()
                .from(emailOutbox)
                .where(eq(emailOutbox.recipientUserId, f.userId));
            expect(
                mails.filter((mail) => mail.template === 'billing.agreement-price-decreased')
            ).toHaveLength(1);
            const [mark] = await tx
                .select()
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.subscriptionId, f.payerId));
            expect(mark).toMatchObject({
                liftedAt: now,
                liftedBy: type === 'admin' ? f.userId : SYSTEM_USER_ID
            });
        });
    });

    it.each([true, false])('fails with the AV7 domain event, open mark = %s', async (openMark) => {
        await withServiceTestTransaction(async (tx) => {
            const f = await fixture(tx, openMark);
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            await failAgreementVersionInTx({
                tx,
                scopeLock,
                payerId: f.payerId,
                versionId: f.applyingVersionId,
                actor: { type: 'job' },
                now
            });
            const versions = await agreementModel.findVersions({ tx, agreementId: f.agreementId });
            expect(versions.find((v) => v.id === f.applyingVersionId)).toMatchObject({
                status: 'FAILED',
                closedAt: now
            });
            expect(versions.find((v) => v.id === f.versionId)?.status).toBe('ACTIVE');
            const events = await domainEventModel.findByEntity({
                tx,
                entityType: 'agreement_version',
                entityId: f.applyingVersionId
            });
            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({
                eventType: 'agreement_version.failed',
                reason: 'AV7',
                actorType: 'job',
                actorId: SYSTEM_USER_ID,
                changes: [{ field: 'agreement_version.status', old: 'APPLYING', new: 'FAILED' }]
            });
            const marks = await tx
                .select()
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.subscriptionId, f.payerId));
            expect(marks).toHaveLength(openMark ? 1 : 0);
            if (openMark)
                expect(marks[0]).toMatchObject({ liftedAt: now, liftedBy: SYSTEM_USER_ID });
        });
    });

    it('refuses to fail a version with the payer of another agreement', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await fixture(tx);
            const other = await fixture(tx);
            const scopeLock = await lockAgreementScope({ tx, agreementId: f.agreementId });
            await expect(
                failAgreementVersionInTx({
                    tx,
                    scopeLock,
                    payerId: other.payerId,
                    versionId: f.applyingVersionId,
                    actor: { type: 'job' },
                    now
                })
            ).rejects.toBeInstanceOf(AgreementVersionRaceError);
            const versions = await agreementModel.findVersions({ tx, agreementId: f.agreementId });
            expect(versions.find((v) => v.id === f.applyingVersionId)?.status).toBe('APPLYING');
            const [mark] = await tx
                .select()
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.subscriptionId, other.payerId));
            expect(mark?.liftedAt).toBeNull();
        });
    });

    it('rolls back AV5 when AV4 affects zero rows', async () => {
        await withServiceTestTransaction(async (tx) => {
            const f = await fixture(tx);
            const original = agreementModel.transitionVersion.bind(agreementModel);
            vi.spyOn(agreementModel, 'transitionVersion').mockImplementation((input) =>
                input.from === 'APPLYING' ? Promise.resolve(false) : original(input)
            );
            await expect(
                tx.transaction(async (nested) => {
                    const scopeLock = await lockAgreementScope({
                        tx: nested,
                        agreementId: f.agreementId
                    });
                    await promoteAgreementVersionInTx({
                        tx: nested,
                        scopeLock,
                        payerId: f.payerId,
                        activeVersionId: f.versionId,
                        applyingVersionId: f.applyingVersionId,
                        actor: { type: 'job' },
                        fromChargeAt: now,
                        now
                    });
                })
            ).rejects.toBeInstanceOf(AgreementVersionRaceError);
            const versions = await agreementModel.findVersions({ tx, agreementId: f.agreementId });
            expect(versions.find((v) => v.id === f.versionId)).toMatchObject({
                status: 'ACTIVE',
                closedAt: null
            });
            expect(versions.find((v) => v.id === f.applyingVersionId)?.status).toBe('APPLYING');
            expect(
                await tx.select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, f.userId))
            ).toHaveLength(0);
        });
    });
});
