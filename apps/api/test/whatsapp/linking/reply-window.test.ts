/**
 * HOS-2185 T-029: the once-per-window gate behind the unlinked notice and the
 * "too many attempts" reply (AC-6), on its in-process fallback (no Redis).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/redis', () => ({ getRedisClient: vi.fn(async () => undefined) }));

import {
    createReplyWindow,
    resetReplyWindowMemory
} from '../../../src/whatsapp/linking/reply-window';

const NOW = new Date('2026-12-05T12:00:00Z');
const HOUR = 60 * 60_000;

describe('createReplyWindow (in-process fallback)', () => {
    afterEach(() => resetReplyWindowMemory());

    it('should let only the first claim per key and window through', async () => {
        // Arrange
        const gate = createReplyWindow({ prefix: 'wa:test', windowMs: 24 * HOUR });

        // Act
        const first = await gate.claim({ subject: '+5493442123456', now: NOW });
        const second = await gate.claim({ subject: '+5493442123456', now: NOW });
        const third = await gate.claim({
            subject: '+5493442123456',
            now: new Date(NOW.getTime() + HOUR)
        });

        // Assert
        expect(first.first).toBe(true);
        expect(second.first).toBe(false);
        expect(third.first).toBe(false);
    });

    it('should hand the slot back on release so the next claim wins again', async () => {
        // Arrange
        const gate = createReplyWindow({ prefix: 'wa:test', windowMs: 24 * HOUR });
        await gate.claim({ subject: '+5493442123456', now: NOW });
        await gate.release({ subject: '+5493442123456' });

        // Act
        const again = await gate.claim({ subject: '+5493442123456', now: NOW });
        const afterAgain = await gate.claim({ subject: '+5493442123456', now: NOW });

        // Assert
        expect(again.first).toBe(true);
        expect(afterAgain.first).toBe(false);
    });

    it('should release only the subject it was given', async () => {
        // Arrange
        const gate = createReplyWindow({ prefix: 'wa:test', windowMs: 24 * HOUR });
        await gate.claim({ subject: 'a', now: NOW });
        await gate.claim({ subject: 'b', now: NOW });
        await gate.release({ subject: 'a' });

        // Act + Assert
        expect((await gate.claim({ subject: 'b', now: NOW })).first).toBe(false);
    });

    it('should open a new window once the previous one expired', async () => {
        // Arrange
        const gate = createReplyWindow({ prefix: 'wa:test', windowMs: 24 * HOUR });
        await gate.claim({ subject: '+5493442123456', now: NOW });

        // Act
        const later = await gate.claim({
            subject: '+5493442123456',
            now: new Date(NOW.getTime() + 24 * HOUR + 1)
        });

        // Assert
        expect(later.first).toBe(true);
    });

    it('should keep subjects and prefixes independent', async () => {
        // Arrange
        const a = createReplyWindow({ prefix: 'wa:a', windowMs: HOUR });
        const b = createReplyWindow({ prefix: 'wa:b', windowMs: HOUR });

        // Act
        const results = [
            await a.claim({ subject: '+5493442123456', now: NOW }),
            await a.claim({ subject: '+5493442999999', now: NOW }),
            await b.claim({ subject: '+5493442123456', now: NOW })
        ];

        // Assert
        expect(results.map((r) => r.first)).toEqual([true, true, true]);
    });

    it('should let exactly one of many concurrent claims through', async () => {
        // Arrange
        const gate = createReplyWindow({ prefix: 'wa:test', windowMs: HOUR });

        // Act
        const results = await Promise.all(
            Array.from({ length: 10 }, () => gate.claim({ subject: '+5493442123456', now: NOW }))
        );

        // Assert
        expect(results.filter((r) => r.first)).toHaveLength(1);
    });
});
