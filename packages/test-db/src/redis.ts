/**
 * Redis isolation per worker: worker `n` uses logical DB `n` (spec section 7.3).
 */
import { z } from 'zod';

/** Highest logical Redis DB in a default Redis configuration (`databases 16`). */
export const MAX_REDIS_DB = 15;

const WorkerRedisUrlInputSchema = z.object({
    baseUrl: z
        .string()
        .refine(
            (value) => /^rediss?:\/\//.test(value) && URL.canParse(value),
            'baseUrl must be a redis:// or rediss:// URL'
        ),
    poolId: z.number().int().min(1).max(MAX_REDIS_DB)
});

/** Input for {@link workerRedisUrl}. */
export interface WorkerRedisUrlInput {
    /** `HOSPEDA_TEST_REDIS_URL`, with or without a DB index. */
    readonly baseUrl: string;
    /** `VITEST_POOL_ID`, 1..15. DB 0 stays for non-worker use. */
    readonly poolId: number;
}

/** Output of {@link workerRedisUrl}. */
export interface WorkerRedisUrlOutput {
    /** `baseUrl` with its path replaced by `/<poolId>`. */
    readonly url: string;
}

/**
 * Rewrites a Redis URL to logical DB `poolId` (1..15). Credentials, host, port
 * and query are kept; any existing DB index is replaced.
 *
 * @param input - {@link WorkerRedisUrlInput}
 * @returns {@link WorkerRedisUrlOutput}
 * @throws {z.ZodError} When the URL is not redis/rediss or poolId is outside 1..15
 *
 * @example
 * ```ts
 * workerRedisUrl({ baseUrl: 'redis://localhost:6381/0', poolId: 2 }).url // "redis://localhost:6381/2"
 * ```
 */
export function workerRedisUrl(input: WorkerRedisUrlInput): WorkerRedisUrlOutput {
    const { baseUrl, poolId } = WorkerRedisUrlInputSchema.parse(input);
    const url = new URL(baseUrl);
    url.pathname = `/${poolId}`;
    return { url: url.toString() };
}
