/**
 * @file auth-rate-limit-storage.ts
 * @description Per-instance rate-limit store for Better Auth (HOS-2766 AC-11).
 *
 * Better Auth's in-memory rate limiter keeps every bucket in ONE module-level
 * `Map`, shared by every instance in the process. With a web and an admin
 * instance, exhausting `/sign-in/email` on one app would throttle the same IP
 * on the other. The admin instance passes {@link createIsolatedRateLimitStorage}
 * as `rateLimit.customStorage`, so its buckets live in a `Map` of its own; the
 * web keeps Better Auth's default store, which the admin no longer touches.
 *
 * The semantics copy Better Auth 1.7.25's memory backend (`decideConsume` and
 * the `memory` branch of `getRateLimitStorage` in
 * `better-auth/dist/api/rate-limiter/index.mjs`): a fixed window that restarts
 * once `window` seconds passed since the last ALLOWED request, a refused
 * request writes nothing, and `retryAfter` is the whole seconds left.
 */

import type { BetterAuthOptions } from 'better-auth';

/** The `customStorage` contract Better Auth expects. */
export type AuthRateLimitStorage = NonNullable<
    NonNullable<BetterAuthOptions['rateLimit']>['customStorage']
>;

/** One rate-limit rule as Better Auth passes it: `window` in seconds. */
interface RateLimitRule {
    readonly window: number;
    readonly max: number;
}

/** One bucket of the store. */
interface Bucket {
    readonly count: number;
    /** Epoch ms of the last allowed request. */
    readonly lastRequest: number;
    /** Epoch ms after which the bucket is ignored and pruned. */
    readonly expiresAt: number;
}

/** Upper bound of buckets kept, same as Better Auth's memory store. */
const MAX_ENTRIES = 100_000;

/**
 * Drops expired buckets and, if still over {@link MAX_ENTRIES}, the oldest
 * inserted ones.
 */
function prune({ store, now }: { readonly store: Map<string, Bucket>; readonly now: number }) {
    for (const [key, bucket] of store) {
        if (now >= bucket.expiresAt) {
            store.delete(key);
        }
    }
    let overflow = store.size - MAX_ENTRIES;
    for (const key of store.keys()) {
        if (overflow <= 0) {
            break;
        }
        store.delete(key);
        overflow--;
    }
}

/**
 * Decides one request against a bucket. Mirrors Better Auth's `decideConsume`.
 */
function decide({
    bucket,
    rule,
    now
}: {
    readonly bucket: Bucket | undefined;
    readonly rule: RateLimitRule;
    readonly now: number;
}): { readonly allowed: boolean; readonly retryAfter: number | null; readonly count: number } {
    const windowMs = rule.window * 1000;
    if (!bucket || now - bucket.lastRequest >= windowMs) {
        return { allowed: true, retryAfter: null, count: 1 };
    }
    if (bucket.count >= rule.max) {
        return {
            allowed: false,
            retryAfter: Math.ceil((bucket.lastRequest + windowMs - now) / 1000),
            count: bucket.count
        };
    }
    return { allowed: true, retryAfter: null, count: bucket.count + 1 };
}

/**
 * Creates a rate-limit store owned by one Better Auth instance.
 *
 * Every call returns a new, empty store: two instances built with it share
 * nothing.
 *
 * @returns A `rateLimit.customStorage` implementation.
 */
export function createIsolatedRateLimitStorage(): AuthRateLimitStorage {
    const store = new Map<string, Bucket>();
    return {
        async consume(key: string, rule: RateLimitRule) {
            const now = Date.now();
            prune({ store, now });
            const current = store.get(key);
            const bucket = current && now < current.expiresAt ? current : undefined;
            const decision = decide({ bucket, rule, now });
            if (decision.allowed) {
                store.set(key, {
                    count: decision.count,
                    lastRequest: now,
                    expiresAt: now + rule.window * 1000
                });
            }
            return { allowed: decision.allowed, retryAfter: decision.retryAfter };
        }
    };
}
