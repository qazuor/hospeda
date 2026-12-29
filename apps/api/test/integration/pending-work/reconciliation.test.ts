import { getDb, inArray, reconciliationMarks } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import {
    cleanupSettleExternalRows,
    seedPaidSubscription,
    seedUser
} from '../billing-refund/settle-external-fixtures';
import { setupPendingQueueApi } from './queue-test-helpers';

const inspect = PermissionEnum.BILLING_SUBSCRIPTION_INSPECT;
const lift = PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK;
const api = setupPendingQueueApi([inspect, lift]);
const key = 'reconciliationMarks';

it('counts only open marks, matches the list total and preserves the rows', async () => {
    const path = 'billing-reconciliation/marks';
    const baseline = await api.total(path);
    const db = getDb();
    const { subscriptionId } = await seedPaidSubscription();
    const liftedBy = await seedUser('pending-marks-lifter');
    const oldest = new Date('1900-01-02T00:00:00Z');
    const rows = await db
        .insert(reconciliationMarks)
        .values([
            { subscriptionId, reason: 'DIVERGENCIA_DE_MONTO', placedAt: oldest },
            {
                subscriptionId,
                reason: 'DIVERGENCIA_DE_MONTO',
                placedAt: new Date('1900-01-01T00:00:00Z'),
                liftedAt: new Date(),
                liftedBy
            }
        ])
        .returning();
    const own = inArray(
        reconciliationMarks.id,
        rows.map(({ id }) => id)
    );
    try {
        expect(await api.read()).toContainEqual({
            key,
            status: 'ok',
            count: baseline + 1,
            oldestAt: oldest.toISOString()
        });
        expect(
            await db.select().from(reconciliationMarks).where(own).orderBy(reconciliationMarks.id)
        ).toEqual([...rows].sort((a, b) => a.id.localeCompare(b.id)));
        expect(await api.total(path)).toBe(baseline + 1);
    } finally {
        await db.delete(reconciliationMarks).where(own);
        await cleanupSettleExternalRows();
    }
});

it.each([inspect, lift])('omits the queue with only %s', async (permission) => {
    expect((await api.read([permission])).map((queue) => queue.key)).not.toContain(key);
});
