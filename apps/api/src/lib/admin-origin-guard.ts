/**
 * @file admin-origin-guard.ts
 * @description Origin rule for the admin surface (HOS-2766 §6.6, review I-2).
 *
 * The admin session cookie is scoped to the apex domain so the admin app and
 * the API share it (`crossSubDomainCookies`), which means a browser also
 * attaches it to requests made by a page on the web origin. The global CORS
 * policy trusts the web origin with credentials, so script injected into a
 * web page could otherwise call `/api/v1/admin/*` and `/api/admin-auth/*` with
 * a staff member's admin session.
 *
 * The guarantee: when a request that would use the admin session carries an
 * `Origin` header, that origin must be the admin app's. Anything else
 * (the web origin, `null`, a deep link, a look-alike host) is refused.
 *
 * Limit: it relies on the browser sending `Origin` on cross-origin requests,
 * which every browser does for `fetch`/XHR with credentials and for non-GET
 * form posts. A request with NO `Origin` header (admin SSR, server to server,
 * e2e request contexts) is allowed through: those callers are not a browser
 * page riding someone else's cookie. A non-browser client can forge the
 * header, but it holds its own cookies, not the victim's.
 *
 * Only the origin of `HOSPEDA_ADMIN_URL` is the admin origin. Aliases added
 * through `HOSPEDA_EXTRA_TRUSTED_ORIGINS` (e.g. a `staging-admin` host) are
 * not distinguishable from web aliases, so they are NOT admin origins.
 */

/**
 * Input for {@link resolveAdminOrigin}. RO-RO.
 */
export interface ResolveAdminOriginInput {
    /** Raw `HOSPEDA_ADMIN_URL` (may carry a path or trailing slash). */
    readonly adminUrl: string | null | undefined;
}

/**
 * Reduces `HOSPEDA_ADMIN_URL` to the origin a browser sends in `Origin`
 * (scheme, lowercased host, non-default port; no path, no trailing slash).
 *
 * @param input - {@link ResolveAdminOriginInput}
 * @returns The origin, or `null` when the value is empty, malformed or not http(s).
 */
export function resolveAdminOrigin({ adminUrl }: ResolveAdminOriginInput): string | null {
    if (!adminUrl) return null;
    try {
        const parsed = new URL(adminUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return parsed.origin;
    } catch {
        return null;
    }
}

/**
 * Input for {@link isOriginRefusedForAdmin}. RO-RO.
 */
export interface IsOriginRefusedForAdminInput {
    /** Raw `Origin` request header; `undefined`/`null` when the request has none. */
    readonly originHeader: string | null | undefined;
    /** Output of {@link resolveAdminOrigin}. */
    readonly adminOrigin: string | null;
}

/**
 * Decides whether a request must NOT use the admin session because of its
 * `Origin` header.
 *
 * @param input - {@link IsOriginRefusedForAdminInput}
 * @returns `false` when there is no `Origin` header or it equals the admin
 *   origin (compared exactly, case-insensitively); `true` otherwise. An
 *   unresolvable admin origin refuses every request that sends an `Origin`.
 */
export function isOriginRefusedForAdmin({
    originHeader,
    adminOrigin
}: IsOriginRefusedForAdminInput): boolean {
    if (originHeader === undefined || originHeader === null) return false;
    if (adminOrigin === null) return true;
    return originHeader.trim().toLowerCase() !== adminOrigin;
}
