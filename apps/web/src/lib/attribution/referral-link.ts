/**
 * @file referral-link.ts
 * @description Referral links (HOS-3056, HOS-3054 spec §7.2). `/r/<code>/` 302s
 * to the API endpoint `GET /api/v1/public/referrals/r/<code>`, which validates
 * the code, sets the `hospeda_ref` attribution cookie (lifetime from
 * `referral_program.cookie_days`, domain shared with Better Auth) and 302s on to
 * the localized signup page.
 *
 * The web page decides nothing: it neither reads the code's validity nor the
 * program values, so it needs no API call, no session and no cookie, and stays
 * session-blind. Setting the cookie on the API keeps the DB value and the
 * cookie-domain rule in one place (see the endpoint's docblock).
 */

/** Longest path segment forwarded; a longer one cannot name a code (`REFERRAL_CODE_MAX_LENGTH` is 16). */
const MAX_FORWARDED_CODE_LENGTH = 64;

/**
 * Builds the API URL a referral link forwards to.
 *
 * The code is URL-encoded and forwarded as-is: the API is the one place that
 * normalises and validates it, and answers an invalid code with the same
 * signup redirect minus the cookie. An absurdly long segment is truncated so a
 * hostile link cannot grow the `Location` header without bound.
 *
 * @param input.code - The raw path segment
 * @param input.apiUrl - The public API base URL, without a trailing slash
 * @returns The absolute `url` to redirect to
 */
export function buildReferralLinkTarget(input: {
    readonly code: string;
    readonly apiUrl: string;
}): { readonly url: string } {
    const code = encodeURIComponent(input.code.slice(0, MAX_FORWARDED_CODE_LENGTH));
    return { url: `${input.apiUrl.replace(/\/$/, '')}/api/v1/public/referrals/r/${code}` };
}

/**
 * Builds the 302 a referral link answers with. `Cache-Control: no-store`: the
 * redirect is per code and must never be shared from a cache.
 *
 * @param input.code - The raw path segment
 * @param input.apiUrl - The public API base URL
 * @param input.baseHeaders - Headers the page pipeline already attached
 * @returns The redirect response
 */
export function buildReferralLinkResponse(input: {
    readonly code: string;
    readonly apiUrl: string;
    readonly baseHeaders: Headers;
}): Response {
    const { url } = buildReferralLinkTarget({ code: input.code, apiUrl: input.apiUrl });
    const headers = new Headers(input.baseHeaders);
    headers.set('Location', url);
    headers.set('Cache-Control', 'no-store');
    return new Response(null, { status: 302, headers });
}
