/**
 * @file auth-rate-limit-storage.test.ts
 * @description HOS-2766 T-024 (AC-11): the admin Better Auth instance keeps
 * its rate-limit buckets in its own store, with the same fixed-window
 * semantics as Better Auth's in-memory backend, so exhausting sign-in on one
 * app never throttles the other.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIsolatedRateLimitStorage } from '../../src/lib/auth-rate-limit-storage';

const RULE = { window: 10, max: 3 } as const;
const KEY = '203.0.113.7|/sign-in/email';

describe('createIsolatedRateLimitStorage', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-10T12:00:00.000Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('allows up to max requests inside the window', async () => {
        // Arrange
        const storage = createIsolatedRateLimitStorage();

        // Act
        const results = [];
        for (let i = 0; i < RULE.max; i++) {
            results.push(await storage.consume(KEY, RULE));
        }

        // Assert
        expect(results).toEqual(Array(RULE.max).fill({ allowed: true, retryAfter: null }));
    });

    it('refuses the request past max with the seconds left until the window ends', async () => {
        // Arrange
        const storage = createIsolatedRateLimitStorage();
        for (let i = 0; i < RULE.max; i++) {
            await storage.consume(KEY, RULE);
            vi.advanceTimersByTime(1_000);
        }

        // Act
        const refused = await storage.consume(KEY, RULE);

        // Assert: the last allowed request was 1 s ago, so 9 s remain.
        expect(refused).toEqual({ allowed: false, retryAfter: 9 });
    });

    it('a refused request does not extend the window', async () => {
        // Arrange
        const storage = createIsolatedRateLimitStorage();
        for (let i = 0; i < RULE.max; i++) {
            await storage.consume(KEY, RULE);
        }
        vi.advanceTimersByTime(5_000);
        await storage.consume(KEY, RULE);

        // Act
        vi.advanceTimersByTime(5_000);
        const afterWindow = await storage.consume(KEY, RULE);

        // Assert
        expect(afterWindow).toEqual({ allowed: true, retryAfter: null });
    });

    it('starts a fresh window once window seconds passed since the last allowed request', async () => {
        // Arrange
        const storage = createIsolatedRateLimitStorage();
        for (let i = 0; i < RULE.max; i++) {
            await storage.consume(KEY, RULE);
        }

        // Act
        vi.advanceTimersByTime(RULE.window * 1_000);
        const results = [];
        for (let i = 0; i < RULE.max; i++) {
            results.push(await storage.consume(KEY, RULE));
        }
        const refused = await storage.consume(KEY, RULE);

        // Assert
        expect(results.every((r) => r.allowed)).toBe(true);
        expect(refused.allowed).toBe(false);
    });

    it('keeps keys apart', async () => {
        // Arrange
        const storage = createIsolatedRateLimitStorage();
        for (let i = 0; i < RULE.max; i++) {
            await storage.consume(KEY, RULE);
        }

        // Act
        const otherKey = await storage.consume('198.51.100.9|/sign-in/email', RULE);

        // Assert
        expect(otherKey.allowed).toBe(true);
    });

    it('two storages share nothing: exhausting one leaves the other untouched', async () => {
        // Arrange
        const web = createIsolatedRateLimitStorage();
        const admin = createIsolatedRateLimitStorage();
        for (let i = 0; i < RULE.max; i++) {
            await web.consume(KEY, RULE);
        }

        // Act
        const webRefused = await web.consume(KEY, RULE);
        const adminAllowed = await admin.consume(KEY, RULE);

        // Assert
        expect(webRefused.allowed).toBe(false);
        expect(adminAllowed).toEqual({ allowed: true, retryAfter: null });
    });
});
