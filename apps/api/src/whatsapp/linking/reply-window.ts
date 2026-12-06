/**
 * Once-per-window reply gate (HOS-2185 T-029, spec 6.4 step 5, AC-6).
 *
 * The bot answers a stranger (an unlinked number, or a sender over the link
 * attempt cap) at most once per window, so the channel cannot be used to farm
 * replies or to probe the linking flow. The first claim in a window wins and
 * every later one is refused until the window ends. Backed by Redis
 * (`SET NX EX`, atomic); without Redis (local dev, tests) it falls back to a
 * per-process map whose read-modify-write has no await. Keys hash the subject,
 * so no phone number is stored in clear.
 *
 * @module whatsapp/linking/reply-window
 */

import { createHash } from 'node:crypto';
import { getRedisClient } from '../../utils/redis';

/** Port the linking port uses to decide whether a reply may go out. */
export interface ReplyWindowPort {
    /**
     * Tries to take the single reply slot of the subject for the current window.
     *
     * @returns `first: true` for the one claim that may reply, `false` after.
     */
    claim(input: {
        readonly subject: string;
        readonly now: Date;
    }): Promise<{ readonly first: boolean }>;
}

/** A {@link ReplyWindowPort} whose slot can be handed back. */
export interface ReleasableReplyWindowPort extends ReplyWindowPort {
    /**
     * Hands the subject's slot back, so the next claim wins again. For a caller
     * that claimed a slot to send a reply and could not send it: a failed reply
     * must not cost the whole window.
     */
    release(input: { readonly subject: string }): Promise<void>;
}

const memory = new Map<string, number>();

/** Above this many entries, expired ones are dropped on the next claim. */
const MEMORY_PRUNE_THRESHOLD = 10_000;

/**
 * Builds a reply window.
 *
 * @param input - `prefix`: Redis key namespace (e.g. `wa:unlinked`). `windowMs`:
 *   length of the window.
 * @returns A {@link ReleasableReplyWindowPort}.
 */
export function createReplyWindow(input: {
    readonly prefix: string;
    readonly windowMs: number;
}): ReleasableReplyWindowPort {
    const { prefix, windowMs } = input;
    const windowSeconds = Math.ceil(windowMs / 1000);
    const keyOf = (subject: string): string =>
        `${prefix}:${createHash('sha256').update(subject).digest('hex')}`;
    return {
        async release({ subject }) {
            const key = keyOf(subject);
            const redis = await getRedisClient();
            if (redis) {
                await redis.del(key);
                return;
            }
            memory.delete(key);
        },
        async claim({ subject, now }) {
            const key = keyOf(subject);
            const redis = await getRedisClient();
            if (redis) {
                const stored = await redis.set(key, '1', 'EX', windowSeconds, 'NX');
                return { first: stored === 'OK' };
            }
            const nowMs = now.getTime();
            if (memory.size > MEMORY_PRUNE_THRESHOLD) {
                for (const [k, expiresAt] of memory) if (expiresAt <= nowMs) memory.delete(k);
            }
            const expiresAt = memory.get(key);
            if (expiresAt !== undefined && expiresAt > nowMs) return { first: false };
            memory.set(key, nowMs + windowMs);
            return { first: true };
        }
    };
}

/** Clears the in-process fallback (tests only). */
export function resetReplyWindowMemory(): void {
    memory.clear();
}
