/**
 * Failed link-code attempts per sender (HOS-2185 T-028 security hardening).
 *
 * Caps how many wrong codes one phone may send per window, so an unlinked
 * sender cannot walk the code space looking for someone else's pending code.
 * Counters live in Redis (INCR + EXPIRE, atomic); without Redis (local dev,
 * tests) they fall back to a per-process map. Keys hash the phone, so no
 * number is stored in clear.
 *
 * @module whatsapp/linking/link-attempts
 */

import { createHash } from 'node:crypto';
import { getRedisClient } from '../../utils/redis';

/** Wrong codes one sender may send per window. */
export const LINK_CODE_MAX_FAILED_ATTEMPTS = 5;

/** Window of the failed-attempt counter. */
export const LINK_CODE_ATTEMPT_WINDOW_MS = 60 * 60_000;

/** Port the link service uses to read and bump a sender's failure counter. */
export interface LinkAttemptsPort {
    /** Whether the sender already reached the cap in the current window. */
    isBlocked(input: { readonly phoneE164: string; readonly now: Date }): Promise<boolean>;
    /** Counts one wrong code for the sender. */
    recordFailure(input: { readonly phoneE164: string; readonly now: Date }): Promise<void>;
}

const keyFor = (phoneE164: string): string =>
    `whatsapp:link-fail:${createHash('sha256').update(phoneE164).digest('hex')}`;

const memory = new Map<string, { count: number; resetAt: number }>();

const memoryCount = (key: string, nowMs: number): number => {
    const entry = memory.get(key);
    if (!entry || entry.resetAt <= nowMs) return 0;
    return entry.count;
};

/**
 * Builds the default failure counter: Redis when available, else in-process.
 *
 * @returns A {@link LinkAttemptsPort}.
 */
export function createLinkAttempts(): LinkAttemptsPort {
    const windowSeconds = Math.ceil(LINK_CODE_ATTEMPT_WINDOW_MS / 1000);
    return {
        async isBlocked({ phoneE164, now }) {
            const key = keyFor(phoneE164);
            const redis = await getRedisClient();
            const count = redis
                ? Number((await redis.get(key)) ?? 0)
                : memoryCount(key, now.getTime());
            return count >= LINK_CODE_MAX_FAILED_ATTEMPTS;
        },
        async recordFailure({ phoneE164, now }) {
            const key = keyFor(phoneE164);
            const redis = await getRedisClient();
            if (redis) {
                const count = await redis.incr(key);
                if (count === 1) await redis.expire(key, windowSeconds);
                return;
            }
            const nowMs = now.getTime();
            const current = memoryCount(key, nowMs);
            const resetAt =
                current === 0
                    ? nowMs + LINK_CODE_ATTEMPT_WINDOW_MS
                    : (memory.get(key)?.resetAt ?? 0);
            memory.set(key, { count: current + 1, resetAt });
        }
    };
}

/** Clears the in-process fallback (tests only). */
export function resetLinkAttemptsMemory(): void {
    memory.clear();
}
