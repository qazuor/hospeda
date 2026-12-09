/**
 * Short-lived memory of the link code behind a phone conflict (HOS-2939 D-6).
 *
 * When a number that is linked to another account sends a link code, the bot
 * answers with the "Pedir revisión" button. The tap arrives later and carries
 * no data (spec 6.2), so to know which account the requester was trying to
 * link, the conflict step remembers the code HASH for the number; the tap step
 * reads it back and looks the code up WITHOUT consuming it. The entry lives as
 * long as a code does: once the code expires the lookup yields nothing and the
 * request is stored without a requester.
 *
 * Backed by Redis (`SET EX`); without Redis (local dev, tests) a per-process
 * map. Keys hash the phone, so no number is stored in clear, and the value is
 * already a hash. Losing an entry only loses the requester id (and its email),
 * never the request.
 *
 * @module whatsapp/linking/link-review-context
 */

import { createHash } from 'node:crypto';
import { getRedisClient } from '../../utils/redis';
import { LINK_CODE_TTL_MS } from './link-service';

/** Port the linking port and the review service use. */
export interface LinkReviewContextPort {
    /** Remembers the code hash the number sent with its phone conflict. */
    remember(input: { readonly phoneE164: string; readonly codeHash: string }): Promise<void>;
    /** The remembered code hash of the number, or null. */
    recall(input: {
        readonly phoneE164: string;
        readonly now: Date;
    }): Promise<{ readonly codeHash: string | null }>;
}

const PREFIX = 'wa:linkreview:code';

const keyOf = (phoneE164: string): string =>
    `${PREFIX}:${createHash('sha256').update(phoneE164).digest('hex')}`;

const memory = new Map<string, { readonly codeHash: string; readonly expiresAt: number }>();

/**
 * Builds the default context store: Redis when available, else in-process.
 *
 * @param input - Optional `now` (the in-process fallback stamps its expiry).
 * @returns A {@link LinkReviewContextPort}.
 */
export function createLinkReviewContext(
    input: { readonly now?: () => Date } = {}
): LinkReviewContextPort {
    const clock = input.now ?? (() => new Date());
    const ttlSeconds = Math.ceil(LINK_CODE_TTL_MS / 1000);
    return {
        async remember({ phoneE164, codeHash }) {
            const key = keyOf(phoneE164);
            const redis = await getRedisClient();
            if (redis) {
                await redis.set(key, codeHash, 'EX', ttlSeconds);
                return;
            }
            memory.set(key, { codeHash, expiresAt: clock().getTime() + LINK_CODE_TTL_MS });
        },
        async recall({ phoneE164, now }) {
            const key = keyOf(phoneE164);
            const redis = await getRedisClient();
            if (redis) return { codeHash: (await redis.get(key)) ?? null };
            const entry = memory.get(key);
            if (!entry || entry.expiresAt <= now.getTime()) return { codeHash: null };
            return { codeHash: entry.codeHash };
        }
    };
}

/** Clears the in-process fallback (tests only). */
export function resetLinkReviewContextMemory(): void {
    memory.clear();
}
