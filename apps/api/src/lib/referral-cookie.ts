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
 *
 * ## Why the NAME is per deployment (the HOS-955 lesson)
 *
 * Staging runs with `NODE_ENV=production`, so staging and production resolve
 * the SAME domain (`hospeda.com.ar`). With one shared name, a staging link
 * would overwrite a production referral cookie in the same browser — exactly
 * how the session cookie used to clobber across environments (HOS-955).
 *
 * A host-only cookie on the API host was rejected: it is only correct if the
 * host that sets it (the web's `PUBLIC_API_URL`, the `/r` redirect target) is
 * the same host every reader posts to — the email signup (also
 * `PUBLIC_API_URL`, from the web app's config) and the OAuth callback (the
 * API's own `HOSPEDA_API_URL`, Better Auth's `baseURL`). Those are two
 * variables in two different Coolify apps that nothing in code ties together,
 * so their agreement cannot be proven here. The name is therefore derived
 * from the same `resolveAuthCookiePrefix` that separates the session cookies,
 * and the shared domain stays.
 */

import { DEFAULT_AUTH_COOKIE_PREFIX, resolveAuthCookiePrefix } from '@repo/config';
import { parse } from 'hono/utils/cookie';
import { env } from '../utils/env';
import { resolveCookieDomain } from './auth-cookie-domain';

/** Base name of the referral attribution cookie (spec §7.2), used as-is in production and dev. */
export const REFERRAL_COOKIE_BASE_NAME = 'hospeda_ref';

/**
 * Resolves the referral cookie name for a deployment. Production, dev and an
 * unset `HOSPEDA_DEPLOY_ENV` keep `hospeda_ref`; any deployment whose auth
 * cookie prefix diverges (staging, `preview`) gets `<prefix>_ref`, e.g.
 * `hospeda-staging_ref`.
 *
 * @param input.deployEnv - Raw `HOSPEDA_DEPLOY_ENV`
 * @returns The cookie `name`
 */
export function resolveReferralCookieName(input: { readonly deployEnv: string | undefined }): {
    readonly name: string;
} {
    const prefix = resolveAuthCookiePrefix({ deployEnv: input.deployEnv, surface: 'web' });
    return {
        name: prefix === DEFAULT_AUTH_COOKIE_PREFIX ? REFERRAL_COOKIE_BASE_NAME : `${prefix}_ref`
    };
}

/**
 * The referral cookie name of THIS deployment.
 *
 * @returns The cookie `name`
 */
export function getReferralCookieName(): { readonly name: string } {
    return resolveReferralCookieName({ deployEnv: env.HOSPEDA_DEPLOY_ENV });
}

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
    const { name } = getReferralCookieName();
    const value = parse(cookieHeader, name)[name];
    return { value: value && value.length > 0 ? value : null };
}
