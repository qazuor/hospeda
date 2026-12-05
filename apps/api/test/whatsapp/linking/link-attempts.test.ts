/**
 * HOS-2185 T-028 hardening: the default failed-attempt counter, on its
 * in-process fallback (no Redis) — cap, window expiry and per-sender keys.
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

    it('should block a sender only once it reached the cap', async () => {
        // Arrange
        const attempts = createLinkAttempts();
        for (let i = 0; i < LINK_CODE_MAX_FAILED_ATTEMPTS - 1; i += 1) {
            await attempts.recordFailure({ phoneE164: PHONE, now: NOW });
        }

        // Act
        const before = await attempts.isBlocked({ phoneE164: PHONE, now: NOW });
        await attempts.recordFailure({ phoneE164: PHONE, now: NOW });
        const after = await attempts.isBlocked({ phoneE164: PHONE, now: NOW });

        // Assert
        expect(before).toBe(false);
        expect(after).toBe(true);
    });

    it('should unblock the sender when the window passes', async () => {
        // Arrange
        const attempts = createLinkAttempts();
        for (let i = 0; i < LINK_CODE_MAX_FAILED_ATTEMPTS; i += 1) {
            await attempts.recordFailure({ phoneE164: PHONE, now: NOW });
        }
        const later = new Date(NOW.getTime() + LINK_CODE_ATTEMPT_WINDOW_MS + 1);

        // Act
        const blocked = await attempts.isBlocked({ phoneE164: PHONE, now: later });

        // Assert
        expect(blocked).toBe(false);
    });

    it('should keep counters per sender', async () => {
        // Arrange
        const attempts = createLinkAttempts();
        for (let i = 0; i < LINK_CODE_MAX_FAILED_ATTEMPTS; i += 1) {
            await attempts.recordFailure({ phoneE164: PHONE, now: NOW });
        }

        // Act
        const other = await attempts.isBlocked({ phoneE164: '+5491199998888', now: NOW });

        // Assert
        expect(other).toBe(false);
    });
});
