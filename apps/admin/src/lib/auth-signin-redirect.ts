/**
 * Pure helpers for the admin login page `/auth/signin` (HOS-2766, spec §6.11).
 *
 * - {@link sanitizeSigninRedirect}: the `?redirect=` the `_authed` guard sets
 *   is honoured only when it is a path inside the admin, so the login can never
 *   be turned into an open redirect.
 * - {@link buildAdminForgotPasswordHref}: "forgot your password?" reuses the
 *   web flow (D-3) with a `callbackUrl` back to this login page.
 *
 * @module lib/auth-signin-redirect
 */

import { ADMIN_HOME_PATH } from './nav/admin-home-path';

/** Where a successful login lands when no valid `redirect` was given. */
export const DEFAULT_SIGNIN_REDIRECT = ADMIN_HOME_PATH;

/** Path of the admin login page, the target of the forgot-password callback. */
export const ADMIN_SIGNIN_PATH = '/auth/signin';

/** Control characters (stripped by browsers in URLs) and backslashes (read as `/`). */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const UNSAFE_REDIRECT_CHARS = /[\u0000-\u001F\u007F\\]/;

/** Fixed origin the redirect is resolved against; only the path part is kept. */
const SANITIZE_BASE_ORIGIN = 'https://admin.invalid';

/**
 * Returns the `redirect` search param when it is a relative admin path, else
 * {@link DEFAULT_SIGNIN_REDIRECT}.
 *
 * Accepted: starts with a single `/` and resolves to the same origin.
 * Rejected: absolute URLs, scheme URLs (`javascript:`), bare words, the
 * protocol-relative forms `//host` and `/\host`, any backslash, and any
 * control character. Browsers strip tab/CR/LF from URLs and treat `\` like
 * `/`, so `/\t/evil.com` would otherwise become `//evil.com` (open redirect).
 * The survivor is resolved against a fixed origin and must stay on it; the
 * returned value is that resolution's `pathname + search + hash`.
 *
 * @param params - RO: `{ redirect }` as parsed from the search params.
 * @returns A safe in-admin path.
 *
 * @example
 * ```ts
 * sanitizeSigninRedirect({ redirect: '/catalogo/alojamientos' }); // '/catalogo/alojamientos'
 * sanitizeSigninRedirect({ redirect: '//evil.com' }); // ADMIN_HOME_PATH
 * sanitizeSigninRedirect({ redirect: '/\t/evil.com' }); // ADMIN_HOME_PATH
 * ```
 */
export const sanitizeSigninRedirect = ({
    redirect
}: {
    readonly redirect: string | undefined;
}): string => {
    if (!redirect?.startsWith('/') || redirect.startsWith('//')) return DEFAULT_SIGNIN_REDIRECT;
    if (UNSAFE_REDIRECT_CHARS.test(redirect)) return DEFAULT_SIGNIN_REDIRECT;
    let resolved: URL;
    try {
        resolved = new URL(redirect, SANITIZE_BASE_ORIGIN);
    } catch {
        return DEFAULT_SIGNIN_REDIRECT;
    }
    if (resolved.origin !== SANITIZE_BASE_ORIGIN) return DEFAULT_SIGNIN_REDIRECT;
    const path = `${resolved.pathname}${resolved.search}${resolved.hash}`;
    return path.startsWith('//') ? DEFAULT_SIGNIN_REDIRECT : path;
};

/**
 * Builds the link to the web's forgot-password page, carrying a `callbackUrl`
 * back to the admin login so the reset flow returns here (D-3, AC-14). The web
 * validates that callback against its allowlist before using it.
 *
 * @param params - RO: `{ siteUrl, adminUrl, locale }`.
 * @returns `{siteUrl}/{locale}/auth/forgot-password/?callbackUrl={adminUrl}/auth/signin`
 */
export const buildAdminForgotPasswordHref = ({
    siteUrl,
    adminUrl,
    locale
}: {
    readonly siteUrl: string;
    readonly adminUrl: string;
    readonly locale: string;
}): string => {
    const target = new URL(`/${locale}/auth/forgot-password/`, siteUrl);
    target.searchParams.set('callbackUrl', new URL(ADMIN_SIGNIN_PATH, adminUrl).toString());
    return target.toString();
};
