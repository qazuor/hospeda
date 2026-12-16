/**
 * GET /api/v1/public/referrals/r/:code (HOS-3056, HOS-3054 spec §7.2, AC-4)
 *
 * The second hop of a referral link. The visitor opens
 * `https://hospeda.com.ar/r/<code>/`; that web page (session-blind, never
 * cached) 302s here, and this endpoint 302s on to the localized signup page.
 *
 * ## Why the API sets the cookie, and not the web page (spec §11)
 *
 * The cookie's `Max-Age` is `referral_program.cookie_days`, a DB value (G7),
 * its `Domain` must be the one Better Auth shares between web and API, and its
 * name is per deployment (`getReferralCookieName`: `hospeda_ref` in production
 * and dev, `hospeda-staging_ref` on staging) because staging and production
 * share that domain (see `lib/referral-cookie.ts`, the HOS-955 lesson).
 * Both already live here: the API reads the DB through `@repo/service-core`
 * and resolves the domain with `resolveCookieDomain`. The web page would need a
 * new public read of the program row plus a second copy of the cookie-domain
 * rule (and a new web env var to carry it). Setting it here keeps one source
 * for each, and the web page stays a static redirect that reads nothing.
 *
 * ## Behaviour
 *
 * - Valid code, program enabled: the signup URL carries `?referral=1` (HOS-3104,
 *   the page shows the referee discount from the public offer), and
 *   `Set-Cookie: <name>=<CODE>` with
 *   `Max-Age = cookie_days * 86400`, `HttpOnly`, `SameSite=Lax`, `Secure`
 *   outside local dev, `Domain` shared with Better Auth. A newer link simply
 *   overwrites the cookie: last click wins.
 * - Malformed or unknown code, a code whose owner is deleted or banned, or the
 *   program off: the same redirect, no cookie.
 * - Rate limit: one bucket per IP across every code (`REFERRAL_LINK_RATE_LIMIT`).
 * - A failure while resolving never strands the visitor: it is logged and the
 *   redirect goes out without a cookie.
 *
 * The response is `Cache-Control: no-store`: it carries a `Set-Cookie`, and the
 * route is not in `PUBLIC_CACHE_ENDPOINTS`.
 */

import { resolveReferralLink } from '@repo/service-core';
import type { Context } from 'hono';
import { setCookie } from 'hono/cookie';
import { buildReferralCookieAttributes, getReferralCookieName } from '../../../lib/referral-cookie';
import { createPerRouteRateLimitMiddleware } from '../../../middlewares/rate-limit';
import { createRouter } from '../../../utils/create-app';
import { env } from '../../../utils/env';
import { apiLogger } from '../../../utils/logger';
import { resolveReturnUrlLocale } from '../../../utils/return-url-locale';

/**
 * IP rate limiter: 60 link visits per 10 minutes per IP, across ALL codes.
 * The fixed `bucketKey` stops a caller from getting a fresh bucket per code.
 */
export const REFERRAL_LINK_RATE_LIMIT = { requests: 60, windowMs: 10 * 60 * 1000 } as const;

const ipRateLimiter = createPerRouteRateLimitMiddleware({
    ...REFERRAL_LINK_RATE_LIMIT,
    bucketKey: '/api/v1/public/referrals/r/:code'
});

/**
 * The query flag a VALID referral link adds to the signup URL (HOS-3104), so
 * the signup page can show the referee discount from the public offer read
 * without reading the HttpOnly attribution cookie or any session.
 */
export const REFERRAL_SIGNUP_FLAG = 'referral' as const;

/**
 * Builds the localized web signup URL the visitor is sent to.
 *
 * @param input.locale - A supported locale
 * @param input.referred - Whether the link was valid and the cookie was set
 * @returns The absolute signup URL
 */
export function buildReferralSignupUrl(input: {
    readonly locale: string;
    readonly referred?: boolean;
}): {
    readonly url: string;
} {
    const siteUrl = env.HOSPEDA_SITE_URL.replace(/\/$/, '');
    const flag = input.referred ? `?${REFERRAL_SIGNUP_FLAG}=1` : '';
    return { url: `${siteUrl}/${input.locale}/auth/signup/${flag}` };
}

/**
 * Handles one referral link visit.
 *
 * @param c - Hono context
 * @returns A 302 to the signup page, with the cookie when the code is valid
 */
async function handler(c: Context): Promise<Response> {
    const locale = resolveReturnUrlLocale(c);
    c.header('Cache-Control', 'no-store');
    let referred = false;

    try {
        const resolution = await resolveReferralLink({ code: c.req.param('code') });
        if (resolution.status === 'VALID') {
            setCookie(
                c,
                getReferralCookieName().name,
                resolution.code,
                buildReferralCookieAttributes({ maxAgeDays: resolution.cookieDays })
            );
            referred = true;
        }
    } catch (error) {
        apiLogger.warn(
            { error: error instanceof Error ? error.message : String(error) },
            'Referral link resolution failed; redirecting without the cookie'
        );
    }

    // HOS-3104: a valid link flags the signup page, which shows the referee discount.
    const { url } = buildReferralSignupUrl({ locale, referred });
    return c.redirect(url, 302);
}

/** Public referral link router, mounted at `/api/v1/public/referrals`. */
export const publicReferralLinkRoute = createRouter()
    .use('/r/*', ipRateLimiter)
    .get('/r/:code', handler);
