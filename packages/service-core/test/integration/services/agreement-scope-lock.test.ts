import { agreementModel, agreements, agreementVersions, eq, subscriptions, users } from '@repo/db';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
    lockAgreementScope,
    lockAgreementScopeForPayer
} from '../../../src/services/billing/agreement/agreement-scope-lock.ts';
import {
    closeServiceTestPool,
    getServiceTestDb,
    getServiceTestPool,
    withServiceTestTransaction
} from './helpers.ts';

afterAll(closeServiceTestPool);

async function seedScope() {
    const db = getServiceTestDb();
    const userId = crypto.randomUUID();
    const agreementId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const olderId = crypto.randomUUID();
    const payerId = crypto.randomUUID();
    await db.transaction(async (tx) => {
        await tx
            .insert(users)
            .values({ id: userId, slug: userId, email: `${userId}@example.test` });
        await tx.insert(agreements).values({
            id: agreementId,
            customerUserId: userId,
            tradeName: 'Lock fixture',
            status: 'OFFERED',
            createdBy: userId
        });
        await tx.insert(agreementVersions).values([
            {
                id: versionId,
                agreementId,
                versionNumber: 2,
                paymentMethod: 'CARD',
                amountMinor: 1500,
                cycle: 'monthly',
                graceDays: 0,
                changeKind: 'INITIAL',
                status: 'OFFERED',
                createdBy: userId
            },
            {
                id: olderId,
                agreementId,
                versionNumber: 1,
                paymentMethod: 'CARD',
                amountMinor: 1500,
                cycle: 'monthly',
                graceDays: 0,
                changeKind: 'INITIAL',
                status: 'WITHDRAWN',
                closedAt: new Date(),
                createdBy: userId
            }
        ]);
        await tx.insert(subscriptions).values({
            id: payerId,
            userId,
            class: 'ACUERDO',
            paymentMethod: 'CARD',
            status: 'PENDING_AUTHORIZATION',
            agreementVersionId: versionId
        });
    });
    return { agreementId, versionId, olderId, payerId };
}

describe('agreement scope lock', () => {
    it('locks agreement then every version in id order, but never the payer', async () => {
        const fixture = await seedScope();
        const order: string[] = [];
        const agreementSpy = vi.spyOn(agreementModel, 'lockAgreement');
        const versionsSpy = vi.spyOn(agreementModel, 'lockVersions');
        try {
            await withServiceTestTransaction(async (tx) => {
                const lock = await lockAgreementScopeForPayer({
                    tx,
                    payerSubscriptionId: fixture.payerId
                });
                expect(lock?.agreementId).toBe(fixture.agreementId);
                expect(agreementSpy.mock.invocationCallOrder[0]).toBeLessThan(
                    versionsSpy.mock.invocationCallOrder[0] ?? 0
                );
                const versions = await versionsSpy.mock.results[0]?.value;
                expect(versions.map((v: { id: string }) => v.id)).toEqual(
                    [fixture.versionId, fixture.olderId].sort()
                );
                const other = await getServiceTestPool().connect();
                try {
                    await other.query('BEGIN');
                    for (const [table, id] of [
                        ['agreement', fixture.agreementId],
                        ['agreement_version', fixture.versionId],
                        ['agreement_version', fixture.olderId]
                    ]) {
                        await other.query('SAVEPOINT probe');
                        try {
                            await other.query(
                                `SELECT id FROM ${table} WHERE id = $1 FOR UPDATE NOWAIT`,
                                [id]
                            );
                            order.push('unlocked');
                        } catch (error) {
                            order.push((error as { code: string }).code);
                        } finally {
                            await other.query('ROLLBACK TO SAVEPOINT probe');
                        }
                    }
                    await other.query(
                        'SELECT id FROM subscription WHERE id = $1 FOR UPDATE NOWAIT',
                        [fixture.payerId]
                    );
                } finally {
                    await other.query('ROLLBACK');
                    other.release();
                }
                expect(order).toEqual(['55P03', '55P03', '55P03']);
            });
        } finally {
            vi.restoreAllMocks();
        }
    });

    it('serializes crossed payer-first and aggregate-first writers without deadlocks', async () => {
        const f = await seedScope();
        const db = getServiceTestDb();
        const results = await Promise.all(
            [true, false, true].map((payerFirst) =>
                db.transaction(async (tx) => {
                    const proof = payerFirst
                        ? await lockAgreementScopeForPayer({ tx, payerSubscriptionId: f.payerId })
                        : await lockAgreementScope({ tx, agreementId: f.agreementId });
                    await tx
                        .select()
                        .from(subscriptions)
                        .where(eq(subscriptions.id, f.payerId))
                        .for('update');
                    return proof?.agreementId;
                })
            )
        );
        expect(results).toEqual([f.agreementId, f.agreementId, f.agreementId]);
    });

    it('takes no aggregate locks for non-agreement rows and refuses absent aggregates', async () => {
        await withServiceTestTransaction(async (tx) => {
            const id = crypto.randomUUID();
            await tx.insert(subscriptions).values({ id, class: 'LAPIDA', status: 'CANCELLED' });
            const spy = vi.spyOn(agreementModel, 'lockAgreement');
            try {
                expect(
                    await lockAgreementScopeForPayer({ tx, payerSubscriptionId: id })
                ).toBeNull();
                expect(spy).not.toHaveBeenCalled();
                await expect(
                    lockAgreementScope({ tx, agreementId: crypto.randomUUID() })
                ).rejects.toMatchObject({ name: 'ServiceError', code: 'NOT_FOUND' });
            } finally {
                spy.mockRestore();
            }
        });
    });
});
