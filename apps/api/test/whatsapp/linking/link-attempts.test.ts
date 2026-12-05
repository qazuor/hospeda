/**
 * HOS-2185 T-028 hardening: the default attempt counter, on its in-process
 * fallback (no Redis) — reservation is counted before the lookup, the cap
 * holds, the window expires and counters are per sender.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/redis', () => ({ getRedisClient: vi.fn(async () => undefined) }));

import {
    createLinkAttempts,
    LINK_CODE_ATTEMPT_WINDOW_MS,
    LINK_CODE_MAX_FAILED_ATTEMPTS,
    resetLinkAttemptsMemory
} from '../../../src/whatsapp/linking/link-attempts';

const NOW = new Date('2026-12-05T12:00:00Z');
const PHONE = '+5491122334455';

describe('createLinkAttempts (in-process fallback)', () => {
    afterEach(() => resetLinkAttemptsMemory());

    it('should allow exactly the cap and refuse the next reservation', async () => {
        // Arrange
        const attempts = createLinkAttempts();

        // Act
        const results = [];
        for (let i = 0; i <= LINK_CODE_MAX_FAILED_ATTEMPTS; i += 1) {
            results.push((await attempts.reserve({ phoneE164: PHONE, now: NOW })).allowed);
        }

        // Assert
        expect(results.filter(Boolean)).toHaveLength(LINK_CODE_MAX_FAILED_ATTEMPTS);
        expect(results.at(-1)).toBe(false);
    });

    it('should hold the cap under concurrent reservations', async () => {
        // Arrange
        const attempts = createLinkAttempts();

        // Act
        const results = await Promise.all(
            Array.from({ length: 20 }, () => attempts.reserve({ phoneE164: PHONE, now: NOW }))
        );

        // Assert
        expect(results.filter((r) => r.allowed)).toHaveLength(LINK_CODE_MAX_FAILED_ATTEMPTS);
    });

    it('should allow again when the window passes', async () => {
        // Arrange
        const attempts = createLinkAttempts();
        for (let i = 0; i < LINK_CODE_MAX_FAILED_ATTEMPTS; i += 1) {
            await attempts.reserve({ phoneE164: PHONE, now: NOW });
        }
        const later = new Date(NOW.getTime() + LINK_CODE_ATTEMPT_WINDOW_MS + 1);

        // Act
        const result = await attempts.reserve({ phoneE164: PHONE, now: later });

        // Assert
        expect(result.allowed).toBe(true);
    });

    it('should keep counters per sender', async () => {
        // Arrange
        const attempts = createLinkAttempts();
        for (let i = 0; i < LINK_CODE_MAX_FAILED_ATTEMPTS; i += 1) {
            await attempts.reserve({ phoneE164: PHONE, now: NOW });
        }

        // Act
        const other = await attempts.reserve({ phoneE164: '+5491199998888', now: NOW });

        // Assert
        expect(other.allowed).toBe(true);
    });
});
