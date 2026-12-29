/**
 * Hides what a person typed in a list from every request of the Umami tracker.
 *
 * Umami (2.18 or later) calls the function named by `data-before-send` with `(type, payload)`
 * before each request and sends what it returns. A custom event and the referrer of the first
 * page take the address from the tracker itself, so cleaning our own pageviews is not enough.
 *
 * @module lib/analytics/umami-before-send
 */

import { cleanUmamiAddress } from '@/lib/analytics/umami-address';

/** Name of the global the `data-before-send` attribute points at. */
export const UMAMI_BEFORE_SEND_GLOBAL = 'hospedaAdminUmamiBeforeSend';

/**
 * Hides what a person typed in the `url` and the `referrer` of a payload. Anything that is not
 * an object passes as it is.
 *
 * @param _type - Kind of request, as the tracker names it.
 * @param payload - What the tracker is about to send.
 * @returns What it has to send.
 */
export function umamiBeforeSend(_type: unknown, payload: unknown): unknown {
    if (typeof payload !== 'object' || payload === null) return payload;
    const clean: Record<string, unknown> = { ...payload };
    for (const field of ['url', 'referrer'] as const) {
        const value = clean[field];
        if (typeof value === 'string') clean[field] = cleanUmamiAddress({ value });
    }
    return clean;
}
