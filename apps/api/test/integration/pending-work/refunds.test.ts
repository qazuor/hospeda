import { getDb, idempotencyKeys, inArray, refundCalls, refunds } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import {
    cleanupSettleExternalRows,
    seedPaidSubscription,
    seedUser
} from '../billing-refund/settle-external-fixtures';
import { setupPendingQueueApi } from './queue-test-helpers';

const api = setupPendingQueueApi([PermissionEnum.BILLING_REFUND]);
const proposed = 'billing-refunds/proposed';
const stuck = 'billing-refunds/stuck';

it('splits refunds by live provider call and matches the two list totals without writing', async () => {
    const [proposedBefore, stuckBefore] = await Promise.all([
        api.total(proposed),
        api.total(stuck)
    ]);
    const db = getDb();
    const { paymentId } = await seedPaidSubscription();
    const confirmedBy = await seedUser('pending-refunds-admin');
    const proposedAt = new Date('1900-01-02T00:00:00Z');
    const stuckAt = new Date('1900-01-03T00:00:00Z');
    const rows = await db
        .insert(refunds)
        .values([
            {
                paymentId,
                amount: 100,
                reason: 'MARK_PROPOSAL',
                status: 'REQUESTED',
                createdAt: proposedAt
            },
            {
                paymentId,
                amount: 100,
                reason: 'MARK_PROPOSAL',
                status: 'CONFIRMED',
                confirmedBy,
                createdAt: stuckAt
            },
            {
                paymentId,
                amount: 100,
                reason: 'REVOCATION',
                status: 'REQUESTED',
                createdAt: new Date('1900-01-01T00:00:00Z')
            }
        ])
        .returning();
    const confirmed = rows.find((row) => row.status === 'CONFIRMED');
    if (!confirmed) throw new Error('Expected a confirmed refund');
    const idempotencyKey = `refund:${confirmed.id}:1`;
    const own = inArray(
        refunds.id,
        rows.map(({ id }) => id)
    );
    const ownCalls = inArray(
        refundCalls.refundId,
        rows.map(({ id }) => id)
    );
    try {
        await db
            .insert(idempotencyKeys)
            .values({ key: idempotencyKey, operation: 'REFUND_CREATE', subjectId: confirmed.id });
        await db
            .insert(refundCalls)
            .values({ refundId: confirmed.id, idempotencyKey, amount: 100 });
        const callsBefore = await db.select().from(refundCalls).where(ownCalls);
        expect(await api.read()).toEqual(
            expect.arrayContaining([
                {
                    key: 'proposedRefunds',
                    status: 'ok',
                    count: proposedBefore + 1,
                    oldestAt: proposedAt.toISOString()
                },
                {
                    key: 'stuckRefunds',
                    status: 'ok',
                    count: stuckBefore + 1,
                    oldestAt: stuckAt.toISOString()
                }
            ])
        );
        expect(await db.select().from(refunds).where(own)).toEqual(expect.arrayContaining(rows));
        expect(await db.select().from(refundCalls).where(ownCalls)).toEqual(callsBefore);
        expect(await api.total(proposed)).toBe(proposedBefore + 1);
        expect(await api.total(stuck)).toBe(stuckBefore + 1);
    } finally {
        await db.delete(refundCalls).where(ownCalls);
        await db.delete(idempotencyKeys).where(inArray(idempotencyKeys.key, [idempotencyKey]));
        await db.delete(refunds).where(own);
        await cleanupSettleExternalRows();
    }
});

it('omits both refund queues without refund permission', async () => {
    const keys = (await api.read([])).map(({ key }) => key);
    expect(keys).not.toContain('proposedRefunds');
    expect(keys).not.toContain('stuckRefunds');
});
