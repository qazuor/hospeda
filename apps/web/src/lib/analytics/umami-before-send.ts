/**
 * @file umami-before-send.ts
 * @description The tracker-level choke point of the URL sanitizer (HOS-3216).
 *
 * Umami (>= 2.18) calls the function named by `data-before-send` with
 * `(type, payload)` before EVERY request it makes (pageview, custom event,
 * identify) and sends whatever it returns. Passing `url` and `referrer` through
 * {@link sanitizeTrackedUrl} here means no call path (our wrappers, a
 * `data-umami-event` click handler, the tracker's own defaults) can send a
 * query-string credential or email.
 */

import { sanitizeTrackedUrl } from '@/lib/analytics/sanitize-tracked-url';

/** Name of the global the tracker script's `data-before-send` points at. */
export const UMAMI_BEFORE_SEND_GLOBAL = 'hospedaUmamiBeforeSend';

/**
 * Sanitizes the `url` and `referrer` of a tracker payload. Other fields pass
 * through untouched. Never throws: a payload that is not an object is returned
 * as is.
 *
 * @param _type - Request type the tracker reports (`event`, `identify`, ...).
 * @param payload - The payload the tracker is about to send.
 * @returns The payload to send.
 */
export function umamiBeforeSend(_type: unknown, payload: unknown): unknown {
    if (typeof payload !== 'object' || payload === null) return payload;
    const next: Record<string, unknown> = { ...(payload as Record<string, unknown>) };
    for (const field of ['url', 'referrer'] as const) {
        const value = next[field];
        if (typeof value === 'string') next[field] = sanitizeTrackedUrl({ url: value });
    }
    return next;
}

/** Publishes {@link umamiBeforeSend} on `window`, where the tracker looks it up. Idempotent. */
export function installUmamiBeforeSend(): void {
    if (typeof window === 'undefined') return;
    Reflect.set(window, UMAMI_BEFORE_SEND_GLOBAL, umamiBeforeSend);
}
