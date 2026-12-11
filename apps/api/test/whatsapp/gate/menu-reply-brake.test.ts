/**
 * HOS-2971: the «menu» reply brake. Pins its key namespace (`wa:menureply`,
 * never the fixed-reply one), its 10 s window and the slot release. The window
 * runs on the in-process fallback; a fake Redis client pins the key and TTL.
 */

import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

const redis = vi.hoisted(() => ({ client: undefined as unknown }));
vi.mock('../../../src/utils/redis', () => ({ getRedisClient: vi.fn(async () => redis.client) }));

import {
    createMenuReplyBrake,
    WHATSAPP_MENU_REPLY_INTERVAL_MS,
    WHATSAPP_MENU_REPLY_PREFIX
} from '../../../src/whatsapp/gate/fixed-reply-brake';
import { resetReplyWindowMemory } from '../../../src/whatsapp/linking/reply-window';

const T0 = new Date('2026-12-05T12:00:00Z');
const SUBJECT = '+5493442123456|categories';
const at = (ms: number): Date => new Date(T0.getTime() + ms);

describe('createMenuReplyBrake', () => {
    afterEach(() => {
        redis.client = undefined;
        resetReplyWindowMemory();
    });

    it('uses a 10 s window under its own wa:menureply namespace', () => {
        // Assert
        expect(WHATSAPP_MENU_REPLY_INTERVAL_MS).toBe(10_000);
        expect(WHATSAPP_MENU_REPLY_PREFIX).toBe('wa:menureply');
    });

    it('refuses the same subject inside 10 s and grants it again at 10 s', async () => {
        // Arrange
        const brake = createMenuReplyBrake();

        // Act
        const first = await brake.claim({ subject: SUBJECT, now: T0 });
        const inside = await brake.claim({ subject: SUBJECT, now: at(9_999) });
        const after = await brake.claim({ subject: SUBJECT, now: at(10_000) });

        // Assert
        expect(first.first).toBe(true);
        expect(inside.first).toBe(false);
        expect(after.first).toBe(true);
    });

    it('keeps subjects apart (another menu target is not braked)', async () => {
        // Arrange
        const brake = createMenuReplyBrake();
        await brake.claim({ subject: SUBJECT, now: T0 });

        // Act
        const other = await brake.claim({ subject: '+5493442123456|category:plan', now: T0 });

        // Assert
        expect(other.first).toBe(true);
    });

    it('wins again right after a release', async () => {
        // Arrange
        const brake = createMenuReplyBrake();
        await brake.claim({ subject: SUBJECT, now: T0 });

        // Act
        await brake.release({ subject: SUBJECT });
        const again = await brake.claim({ subject: SUBJECT, now: at(1) });

        // Assert
        expect(again.first).toBe(true);
    });

    it('stores the slot in Redis under wa:menureply with a 10 s TTL, and deletes it on release', async () => {
        // Arrange
        const set = vi.fn(async () => 'OK');
        const del = vi.fn(async () => 1);
        redis.client = { set, del };
        const brake = createMenuReplyBrake();
        const key = `wa:menureply:${createHash('sha256').update(SUBJECT).digest('hex')}`;

        // Act
        await brake.claim({ subject: SUBJECT, now: T0 });
        await brake.release({ subject: SUBJECT });

        // Assert
        expect(set).toHaveBeenCalledWith(key, '1', 'EX', 10, 'NX');
        expect(del).toHaveBeenCalledWith(key);
    });
});
