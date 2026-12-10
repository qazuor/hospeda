/**
 * Password-reset round trip back to the admin login (HOS-2766, D-3, AC-14).
 *
 * The admin login links to the web's forgot-password page with
 * `?callbackUrl={adminUrl}/auth/signin`. The web never trusts that value as
 * is: every helper here runs it through {@link validateCallbackUrl} (exact
 * site/admin origins, `*.hospeda.com.ar`, and localhost in development) and
 * drops it otherwise.
 *
 * - Forgot-password page: {@link appendResetCallbackUrl} adds the callback to
 *   the `redirectTo` the island sends Better Auth, so the API can put it on the
 *   link of the mail.
 * - Reset-password page: {@link resolveResetSignInUrl} turns it into the login
 *   the island lands on after the password changes.
 *
 * Pure: the environment is injected, like `validateCallbackUrl`.
 *
 * @module auth-reset-callback
 */

import { validateCallbackUrl } from './auth-callback';

/** Allowlist context shared by both helpers (see `validateCallbackUrl`). */
export interface ResetCallbackContext {
    readonly siteUrl: string;
    readonly adminUrl: string | undefined;
    readonly isProduction: boolean;
}

/**
 * Appends a validated `callbackUrl` to the reset-password URL that becomes the
 * forgot-password request's `redirectTo`.
 *
 * @param params - RO: the reset URL, the raw `callbackUrl` query value and the
 *   allowlist context.
 * @returns The reset URL with `callbackUrl` appended, or unchanged when the
 *   callback is absent or not allowed.
 */
export function appendResetCallbackUrl({
    resetPasswordUrl,
    rawCallbackUrl,
    siteUrl,
    adminUrl,
    isProduction
}: ResetCallbackContext & {
    readonly resetPasswordUrl: string;
    readonly rawCallbackUrl: string | null | undefined;
}): string {
    const callbackUrl = validateCallbackUrl({
        url: rawCallbackUrl ?? '',
        siteUrl,
        adminUrl,
        isProduction
    });
    if (!callbackUrl) return resetPasswordUrl;
    const separator = resetPasswordUrl.includes('?') ? '&' : '?';
    return `${resetPasswordUrl}${separator}callbackUrl=${encodeURIComponent(callbackUrl)}`;
}

/**
 * Picks the login the reset-password island sends the user to once the
 * password changed: the validated `callbackUrl` (the admin signin when the
 * reset started there), else the web's own signin.
 *
 * @param params - RO: the raw `callbackUrl` query value, the web signin URL to
 *   fall back to, and the allowlist context.
 * @returns The URL to land on after a successful reset.
 */
export function resolveResetSignInUrl({
    rawCallbackUrl,
    fallbackSignInUrl,
    siteUrl,
    adminUrl,
    isProduction
}: ResetCallbackContext & {
    readonly rawCallbackUrl: string | null | undefined;
    readonly fallbackSignInUrl: string;
}): string {
    return (
        validateCallbackUrl({
            url: rawCallbackUrl ?? '',
            siteUrl,
            adminUrl,
            isProduction
        }) ?? fallbackSignInUrl
    );
}
