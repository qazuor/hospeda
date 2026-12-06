/**
 * Shared harness of the WhatsApp assistant protected route tests (HOS-2185 T-030).
 *
 * The linking layer is replaced by an in-memory store so a test can issue a
 * code, unlink and read the status again through the real HTTP stack. The
 * store keeps the semantics of the real services (one active link per user,
 * an unlink frees the user).
 *
 * @module test/routes/whatsapp-assistant/harness
 */
import { RoleEnum } from '@repo/schemas';
import { env } from '../../../src/utils/env';

export const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const LINK_CODE = 'HOS-K7PM-3QXD';
export const LINK_CODE_EXPIRES_AT = new Date('2026-12-05T20:15:00.000Z');
export const LINKED_AT = new Date('2026-12-01T09:30:00.000Z');

/** The slice of the real env the routes read, reached through the live binding. */
type RouteTestEnv = {
    HOSPEDA_WHATSAPP_ASSISTANT_ENABLED: boolean;
    HOSPEDA_WHATSAPP_DISPLAY_PHONE: string | undefined;
};

/** `env` is reassigned by `validateApiEnv()`, so it is read through this accessor. */
export const mockEnv = new Proxy({} as RouteTestEnv, {
    get: (_t, key) => (env as unknown as Record<string | symbol, unknown>)[key],
    set: (_t, key, value) => {
        (env as unknown as Record<string | symbol, unknown>)[key] = value;
        return true;
    }
});

/** In-memory link of the signed-in user. */
export const linkStore: { link: { phoneE164: string; linkedAt: Date } | null } = { link: null };

/** Headers of a signed-in user. */
export function userHeaders(): Record<string, string> {
    return {
        'user-agent': 'vitest',
        accept: 'application/json',
        'x-mock-actor-id': ACTOR_ID,
        'x-mock-actor-role': RoleEnum.USER,
        'x-mock-actor-permissions': JSON.stringify([])
    };
}

/** Headers of the guest actor (real UUID, GUEST role). */
export function guestHeaders(): Record<string, string> {
    return {
        'user-agent': 'vitest',
        accept: 'application/json',
        'x-mock-actor-id': '00000000-0000-4000-8000-000000000000',
        'x-mock-actor-role': RoleEnum.GUEST,
        'x-mock-actor-permissions': JSON.stringify([])
    };
}

/** Headers of a request with no session at all. */
export function anonymousHeaders(): Record<string, string> {
    return { 'user-agent': 'vitest', accept: 'application/json' };
}

/** Resets the env flags and the store to "assistant on, number configured, no link". */
export function resetHarness(): void {
    mockEnv.HOSPEDA_WHATSAPP_ASSISTANT_ENABLED = true;
    mockEnv.HOSPEDA_WHATSAPP_DISPLAY_PHONE = '+5493442000000';
    linkStore.link = null;
}
