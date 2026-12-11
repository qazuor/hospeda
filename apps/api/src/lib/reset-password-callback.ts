/**
 * @file reset-password-callback.ts
 * @description Carries the admin's "return to login" callback into the
 * password-reset mail (HOS-2766, D-3, AC-14).
 *
 * "Forgot your password?" on the admin login reuses the web flow. The web's
 * forgot-password page passes Better Auth a `redirectTo` that is the web reset
 * page with a `callbackUrl` back to the admin signin. Better Auth then calls
 * `sendResetPassword` with
 * `url = ${baseURL}/reset-password/${token}?callbackURL=${redirectTo}`
 * (better-auth `api/routes/password`). These helpers dig the nested
 * `callbackUrl` out of that url and put it on the link of the mail, but only
 * when its origin is EXACTLY the admin's or the site's: anything else is
 * dropped and the link stays as it was before HOS-2766.
 */

/**
 * Returns the origin of a URL, or `null` when it does not parse.
 *
 * @param params - RO: `{ url }`.
 * @returns The origin, or `null`.
 */
const safeOrigin = ({ url }: { readonly url: string }): string | null => {
    try {
        return new URL(url).origin;
    } catch {
        return null;
    }
};

/**
 * Input for {@link resolveResetEmailCallbackUrl}. RO-RO.
 */
export interface ResolveResetEmailCallbackUrlInput {
    /** The `url` Better Auth passes to `sendResetPassword`. */
    readonly baResetUrl: string;
    /** `HOSPEDA_SITE_URL`. */
    readonly siteUrl: string;
    /** `HOSPEDA_ADMIN_URL`. */
    readonly adminUrl: string;
}

/**
 * Extracts the nested `callbackUrl` from Better Auth's reset url and accepts it
 * only when its origin equals the admin's or the site's origin exactly.
 *
 * @param input - {@link ResolveResetEmailCallbackUrlInput}
 * @returns The accepted callback URL, or `null` (absent, malformed or foreign).
 *
 * @example
 * ```ts
 * resolveResetEmailCallbackUrl({
 *     baResetUrl: 'https://api.x/api/auth/reset-password/t?callbackURL=%2Fes%2Fauth%2Freset-password%2F%3FcallbackUrl%3Dhttps%253A%252F%252Fadmin.x%252Fauth%252Fsignin',
 *     siteUrl: 'https://x',
 *     adminUrl: 'https://admin.x'
 * }); // => 'https://admin.x/auth/signin'
 * ```
 */
export function resolveResetEmailCallbackUrl({
    baResetUrl,
    siteUrl,
    adminUrl
}: ResolveResetEmailCallbackUrlInput): string | null {
    const siteOrigin = safeOrigin({ url: siteUrl });
    const allowedOrigins = [siteOrigin, safeOrigin({ url: adminUrl })].filter(
        (origin): origin is string => origin !== null
    );
    if (!siteOrigin || allowedOrigins.length === 0) return null;

    try {
        const redirectTo = new URL(baResetUrl).searchParams.get('callbackURL');
        if (!redirectTo) return null;
        const callbackUrl = new URL(redirectTo, siteOrigin).searchParams.get('callbackUrl');
        if (!callbackUrl) return null;
        const callback = new URL(callbackUrl);
        if (callback.protocol !== 'http:' && callback.protocol !== 'https:') return null;
        return allowedOrigins.includes(callback.origin) ? callback.toString() : null;
    } catch {
        return null;
    }
}

/**
 * Input for {@link buildResetPasswordEmailUrl}. RO-RO.
 */
export interface BuildResetPasswordEmailUrlInput extends ResolveResetEmailCallbackUrlInput {
    /** The reset token Better Auth issued. */
    readonly token: string;
}

/**
 * Builds the link of the password-reset mail: the web reset page with the
 * token, plus `callbackUrl` only when {@link resolveResetEmailCallbackUrl}
 * accepts one.
 *
 * @param input - {@link BuildResetPasswordEmailUrlInput}
 * @returns `{site}/es/auth/reset-password?token=…[&callbackUrl=…]`
 */
export function buildResetPasswordEmailUrl({
    token,
    baResetUrl,
    siteUrl,
    adminUrl
}: BuildResetPasswordEmailUrlInput): string {
    const siteOrigin = siteUrl.replace(/\/$/, '');
    const base = `${siteOrigin}/es/auth/reset-password?token=${encodeURIComponent(token)}`;
    const callbackUrl = resolveResetEmailCallbackUrl({ baResetUrl, siteUrl, adminUrl });
    return callbackUrl ? `${base}&callbackUrl=${encodeURIComponent(callbackUrl)}` : base;
}
