/**
 * Password-reset round trip back to the admin login (HOS-2766, D-3, AC-14).
 *
 * The admin login links to the web's forgot-password page with
 * `?callbackUrl={adminUrl}/auth/signin`. The web never trusts that value as
 * is: every helper here accepts it only when its origin is EXACTLY the
 * configured admin origin or the configured site origin, the same rule the
 * API applies when it puts the callback on the link of the mail
 * (`apps/api/src/lib/reset-password-callback.ts`). Anything else (another
 * `*.hospeda.com.ar` subdomain, another scheme or port, localhost on a port
 * that is not the admin's or the site's) is dropped. The generic
 * `validateCallbackUrl` is deliberately NOT used: it trusts every Hospeda
 * subdomain and any localhost port off production.
 *
 * - Forgot-password page: {@link appendResetCallbackUrl} adds the callback to
 *   the `redirectTo` the island sends Better Auth, so the API can put it on the
 *   link of the mail.
 * - Reset-password page: {@link resolveResetSignInUrl} turns it into the login
 *   the island lands on after the password changes.
 *
 * Pure: the environment is injected.
 *
 * @module auth-reset-callback
 */

/** Allowlist context shared by both helpers: the two exact origins accepted. */
export interface ResetCallbackContext {
    /** `HOSPEDA_SITE_URL`: its origin is accepted. */
    readonly siteUrl: string;
    /** `HOSPEDA_ADMIN_URL`: its origin is accepted when configured. */
    readonly adminUrl: string | undefined;
}

/**
 * Returns the origin of a URL, or `null` when it is absent or does not parse.
 *
 * @param params - RO: `{ url }`.
 * @returns The origin, or `null`.
 */
const safeOrigin = ({ url }: { readonly url: string | undefined }): string | null => {
    if (!url) return null;
    try {
        return new URL(url).origin;
    } catch {
        return null;
    }
};

/**
 * Accepts a raw callback only when it is an absolute http(s) URL whose origin
 * equals the admin's or the site's origin exactly.
 *
 * @param params - RO: the raw callback and the allowlist context.
 * @returns The callback as received, or `null` when absent or not allowed.
 */
const validateResetCallbackUrl = ({
    rawCallbackUrl,
    siteUrl,
    adminUrl
}: ResetCallbackContext & {
    readonly rawCallbackUrl: string | null | undefined;
}): string | null => {
    if (!rawCallbackUrl || rawCallbackUrl.trim().length === 0) return null;
    let parsed: URL;
    try {
        parsed = new URL(rawCallbackUrl);
    } catch {
        return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const allowedOrigins = [safeOrigin({ url: siteUrl }), safeOrigin({ url: adminUrl })].filter(
        (origin): origin is string => origin !== null
    );
    return allowedOrigins.includes(parsed.origin) ? rawCallbackUrl : null;
};

/**
 * Appends a validated `callbackUrl` to the reset-password URL that becomes the
 * forgot-password request's `redirectTo`.
 *
 * @param params - RO: the reset URL, the raw `callbackUrl` query value and the
 *   allowlist context.
 * @returns The reset URL with `callbackUrl` appended, or unchanged when the
 *   callback is absent or not one of the two exact origins.
 */
export function appendResetCallbackUrl({
    resetPasswordUrl,
    rawCallbackUrl,
    siteUrl,
    adminUrl
}: ResetCallbackContext & {
    readonly resetPasswordUrl: string;
    readonly rawCallbackUrl: string | null | undefined;
}): string {
    const callbackUrl = validateResetCallbackUrl({ rawCallbackUrl, siteUrl, adminUrl });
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
    adminUrl
}: ResetCallbackContext & {
    readonly rawCallbackUrl: string | null | undefined;
    readonly fallbackSignInUrl: string;
}): string {
    return validateResetCallbackUrl({ rawCallbackUrl, siteUrl, adminUrl }) ?? fallbackSignInUrl;
}

/**
 * Tells whether the validated `callbackUrl` points at the ADMIN app (HOS-3118).
 *
 * The web and the admin keep separate sessions (HOS-2766), so a reset that
 * started from the admin login does not need the web session closed to sign in
 * there. Only the exact configured admin origin counts: an absent, malformed,
 * untrusted or web-origin callback answers `false`, and so does a deployment
 * where the admin and the site share an origin (nothing to tell apart).
 *
 * @param params - RO: the raw `callbackUrl` query value and the allowlist context.
 * @returns `true` only when the callback is allowed and its origin is the admin's.
 */
export function isAdminResetCallback({
    rawCallbackUrl,
    siteUrl,
    adminUrl
}: ResetCallbackContext & {
    readonly rawCallbackUrl: string | null | undefined;
}): boolean {
    const callbackUrl = validateResetCallbackUrl({ rawCallbackUrl, siteUrl, adminUrl });
    if (!callbackUrl) return false;
    const adminOrigin = safeOrigin({ url: adminUrl });
    if (!adminOrigin || adminOrigin === safeOrigin({ url: siteUrl })) return false;
    return new URL(callbackUrl).origin === adminOrigin;
}
