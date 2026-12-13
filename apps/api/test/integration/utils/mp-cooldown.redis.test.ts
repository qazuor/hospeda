import Redis from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMercadoPagoRedisCoolDownStore } from '../../../src/utils/mp-cooldown-redis-store';

const redisUrl = process.env.HOSPEDA_TEST_REDIS_URL;
const COOLDOWN_KEY = 'mp:cooldown-until';
// The worker setup gives each vitest worker its own logical Redis DB, but two
// worktrees running this suite on the same local Redis share DBs 1..N (HOS-2799
// T-5.5). So this file never flushes the DB: its client prefixes every key with
// this run's id and worker, and it deletes only the key it wrote. The store keeps
// its production key; ioredis' `keyPrefix` also rewrites the KEYS of the store's
// EVAL, which the first test proves by reading the value back through the prefix.
const KEY_PREFIX = `it:${process.env.HOSPEDA_TEST_RUN_ID ?? 'norun'}:w${process.env.VITEST_POOL_ID ?? '0'}:`;
const client = redisUrl
    ? new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 0, keyPrefix: KEY_PREFIX })
    : undefined;

describe.skipIf(!redisUrl)('Redis shared provider cool-down integration', () => {
    beforeAll(async () => {
        await client?.connect();
        await client?.del(COOLDOWN_KEY);
    });
    afterAll(async () => {
        await client?.del(COOLDOWN_KEY);
        await client?.quit();
    });

    it('shares a 429 deadline across stores and keeps the maximum TTL', async () => {
        const first = createMercadoPagoRedisCoolDownStore({ redisUrl: redisUrl!, client: client! });
        const second = createMercadoPagoRedisCoolDownStore({
            redisUrl: redisUrl!,
            client: client!
        });
        const until = Date.now() + 10_000;
        first.extend({ until });
        await new Promise((resolve) => setTimeout(resolve, 10));
        first.extend({ until: Date.now() + 5_000 });
        await second.refresh?.();
        expect(second.until()).toBeGreaterThan(Date.now());
        const stored = Number(await client!.get(COOLDOWN_KEY));
        expect(stored).toBeGreaterThanOrEqual(until);
        expect(await client!.pttl(COOLDOWN_KEY)).toBeGreaterThan(9_000);
    });

    it('falls back within 50 ms and warns once when its own client cannot connect (kills a swallowed outage)', async () => {
        const warn = vi.fn();
        const store = createMercadoPagoRedisCoolDownStore({
            redisUrl: 'redis://127.0.0.1:1',
            logger: { warn, info: vi.fn() } as never
        });
        // Let the dedicated client fail its first connection and emit `error` before any refresh.
        await new Promise((resolve) => setTimeout(resolve, 300));
        try {
            const start = Date.now();
            expect(await store.refresh?.()).toEqual({ fallback: true });
            expect(await store.refresh?.()).toEqual({ fallback: true });
            expect(Date.now() - start).toBeLessThan(50);
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            // The store owns this client and retries forever; with workers the fork
            // lives on into other files, so stop it here (HOS-2799 T-5.5).
            await store.close?.();
        }
    });
});
