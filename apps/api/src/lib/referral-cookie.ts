/**
 * @file referral-cookie.ts
 * @description The `hospeda_ref` referral attribution cookie (HOS-3056, HOS-3054
 * spec §7.2): its name, the attributes it is written with, and how it is read
 * back from the request headers of a Better Auth hook.
 *
 * The cookie is written by the API (`GET /api/v1/public/referrals/r/:code`)
 * and read by the API (the `user.create.after` hook), but it must be visible on
 * BOTH the web and API hosts, so it is scoped to the same registrable domain as
 * the Better Auth session cookie. The domain is resolved by
 * {@link resolveCookieDomain}, the same function Better Auth's
 * `crossSubDomainCookies` uses — no new env var:
 *
 * - production and staging: `hospeda.com.ar`;
 * - local dev: `HOSPEDA_DEV_COOKIE_DOMAIN` when set, else host-only. Host-only
 *   still works on `localhost`, because a cookie is not scoped by port: the
 *   cookie set by the API on `localhost:3001` is sent with the web form's
 *   signup request to `localhost:3001` and seen by the hook (spec R-3).
 */

import { parse } from 'hono/utils/cookie';
import { env } from '../utils/env';
import { resolveCookieDomain } from './auth-cookie-domain';

/** Name of the referral attribution cookie (spec §7.2). */
export const REFERRAL_COOKIE_NAME = 'hospeda_ref';

/** Seconds in one day, to turn `referral_program.cookie_days` into `Max-Age`. */
const SECONDS_PER_DAY = 86_400;

/** Attributes of the referral cookie, in the shape `hono/cookie` and better-call accept. */
export interface ReferralCookieAttributes {
    readonly maxAge: number;
    readonly httpOnly: true;
    readonly secure: boolean;
    readonly sameSite: 'Lax';
    readonly path: '/';
    readonly domain?: string;
}

/**
 * Builds the attributes of the referral cookie.
 *
 * `Secure` only in production, like Better Auth's `useSecureCookies`: local
 * dev is plain HTTP, where a `Secure` cookie would be dropped.
 *
 * @param input.maxAgeDays - Lifetime in days (`referral_program.cookie_days`);
 *   `0` deletes the cookie
 * @returns The cookie attributes
 */
export function buildReferralCookieAttributes(input: {
    readonly maxAgeDays: number;
}): ReferralCookieAttributes {
    const domain = resolveCookieDomain({
        nodeEnv: env.NODE_ENV,
        devCookieDomain: env.HOSPEDA_DEV_COOKIE_DOMAIN
    });
    return {
        maxAge: input.maxAgeDays * SECONDS_PER_DAY,
        httpOnly: true,
        secure: env.NODE_ENV === 'production',
        sameSite: 'Lax',
        path: '/',
        ...(domain ? { domain } : {})
    };
}

/**
 * Reads the raw referral cookie value from a set of request headers.
 *
 * @param input.headers - The request headers, when there are any
 * @returns The raw `value`, or `null` when the cookie is absent or empty
 */
export function readReferralCookie(input: { readonly headers: Headers | null | undefined }): {
    readonly value: string | null;
} {
    const cookieHeader = input.headers?.get?.('cookie');
    if (!cookieHeader) {
        return { value: null };
    }
    const value = parse(cookieHeader, REFERRAL_COOKIE_NAME)[REFERRAL_COOKIE_NAME];
    return { value: value && value.length > 0 ? value : null };
}
