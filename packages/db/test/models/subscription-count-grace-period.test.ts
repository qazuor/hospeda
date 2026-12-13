import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import { SubscriptionModel } from '../../src/models/subscription/subscription.model';

const { where } = vi.hoisted(() => ({
    where: vi.fn<(predicate: SQL) => Promise<{ count: number }[]>>()
}));

vi.mock('../../src/client', () => ({
    getDb: () => ({ select: () => ({ from: () => ({ where }) }) })
}));

describe('SubscriptionModel.countGracePeriodForUser', () => {
    it('queries only grace-period rows belonging to the requested user', async () => {
        where.mockResolvedValue([{ count: 2 }]);

        const result = await new SubscriptionModel().countGracePeriodForUser({ userId: 'owner' });

        expect(result).toBe(2);
        const [predicate] = where.mock.lastCall ?? [];
        if (!predicate) throw new Error('Missing subscription filter');
        const { sql, params } = new PgDialect().sqlToQuery(predicate);
        expect(sql).toContain('"user_id" = $1');
        expect(sql).toContain('"status" = $2');
        expect(params).toEqual(['owner', 'GRACE_PERIOD']);
    });
});
