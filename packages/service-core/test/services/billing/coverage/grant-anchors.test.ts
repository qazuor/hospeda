import type { DrizzleClient } from '@repo/db';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { expect, it, vi } from 'vitest';
import { readLiveGrantAnchors } from '../../../../src/services/billing/coverage/grant-anchors';

it('only queries non-revoked grants of the beneficiary when reading all anchors', async () => {
    const userId = '11111111-1111-4111-8111-111111111111';
    const where = vi.fn(async (_predicate: SQL) => []);
    const innerJoin = vi.fn().mockReturnThis();
    const tx = {
        select: () => ({ from: () => ({ innerJoin, where }) })
    } as unknown as DrizzleClient;

    await readLiveGrantAnchors({ userId, tx });

    expect(where).toHaveBeenCalledTimes(1);
    const predicate = where.mock.calls[0]?.[0];
    if (!predicate) throw new Error('Missing live-grant predicate');
    const { sql, params } = new PgDialect().sqlToQuery(predicate);
    expect(sql).toContain('"permanent_grant"."beneficiary_user_id" = $1');
    expect(sql).toContain('"permanent_grant"."revoked_at" is null');
    expect(params).toEqual([userId]);
});
