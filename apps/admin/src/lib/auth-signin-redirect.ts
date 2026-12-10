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

/** Where a successful login lands when no valid `redirect` was given. */
export const DEFAULT_SIGNIN_REDIRECT = '/dashboard';

/** Path of the admin login page, the target of the forgot-password callback. */
export const ADMIN_SIGNIN_PATH = '/auth/signin';

/**
 * Returns the `redirect` search param when it is a relative admin path, else
 * {@link DEFAULT_SIGNIN_REDIRECT}.
 *
 * Accepted: starts with a single `/`. Rejected: absolute URLs, scheme URLs
 * (`javascript:`), bare words, and the protocol-relative forms `//host` and
 * `/\host` (browsers treat a backslash like a slash there).
 *
 * @param params - RO: `{ redirect }` as parsed from the search params.
 * @returns A safe in-admin path.
 *
 * @example
 * ```ts
 * sanitizeSigninRedirect({ redirect: '/accommodations' }); // '/accommodations'
 * sanitizeSigninRedirect({ redirect: '//evil.com' }); // '/dashboard'
 * ```
 */
export const sanitizeSigninRedirect = ({
    redirect
}: {
    readonly redirect: string | undefined;
}): string => {
    if (!redirect || !redirect.startsWith('/')) return DEFAULT_SIGNIN_REDIRECT;
    const second = redirect.charAt(1);
    if (second === '/' || second === '\\') return DEFAULT_SIGNIN_REDIRECT;
    return redirect;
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
