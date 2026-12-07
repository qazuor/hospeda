/**
 * Link-code attempts per sender (HOS-2185 T-028 security hardening).
 *
 * Caps how many codes one phone may try per window, so an unlinked sender
 * cannot walk the code space looking for someone else's pending code. An
 * attempt is RESERVED (counted) before the code is looked up, atomically, so
 * concurrent messages from one sender cannot all slip past the check.
 * Counters live in Redis (`SET NX EX` then `INCR`, so the key always carries
 * its TTL); without Redis (local dev, tests) they fall back to a per-process
 * map, whose read-modify-write has no await and is therefore atomic. Keys hash
 * the phone, so no number is stored in clear.
 *
 * @module whatsapp/linking/link-attempts
 */

import { createHash } from 'node:crypto';
import { getRedisClient } from '../../utils/redis';

/** Codes one sender may try per window. */
export const LINK_CODE_MAX_FAILED_ATTEMPTS = 5;

/** Window of the attempt counter. */
export const LINK_CODE_ATTEMPT_WINDOW_MS = 60 * 60_000;

/** Port the link service uses to reserve an attempt for a sender. */
export interface LinkAttemptsPort {
    /**
     * Counts one attempt for the sender and says whether it is within the cap.
     * Called BEFORE the code lookup.
     */
    reserve(input: {
        readonly phoneE164: string;
        readonly now: Date;
    }): Promise<{ readonly allowed: boolean }>;
}

const keyFor = (phoneE164: string): string =>
    `whatsapp:link-attempt:${createHash('sha256').update(phoneE164).digest('hex')}`;

const memory = new Map<string, { count: number; resetAt: number }>();

/**
 * Builds the default attempt counter: Redis when available, else in-process.
 *
 * @returns A {@link LinkAttemptsPort}.
 */
export function createLinkAttempts(): LinkAttemptsPort {
    const windowSeconds = Math.ceil(LINK_CODE_ATTEMPT_WINDOW_MS / 1000);
    return {
        async reserve({ phoneE164, now }) {
            const key = keyFor(phoneE164);
            const redis = await getRedisClient();
            if (redis) {
                await redis.set(key, '0', 'EX', windowSeconds, 'NX');
                const count = await redis.incr(key);
                return { allowed: count <= LINK_CODE_MAX_FAILED_ATTEMPTS };
            }
            const nowMs = now.getTime();
            const entry = memory.get(key);
            const live = entry && entry.resetAt > nowMs ? entry : undefined;
            const next = {
                count: (live?.count ?? 0) + 1,
                resetAt: live?.resetAt ?? nowMs + LINK_CODE_ATTEMPT_WINDOW_MS
            };
            memory.set(key, next);
            return { allowed: next.count <= LINK_CODE_MAX_FAILED_ATTEMPTS };
        }
    };
}

/** Clears the in-process fallback (tests only). */
export function resetLinkAttemptsMemory(): void {
    memory.clear();
}
