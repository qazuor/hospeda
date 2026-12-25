/**
 * @file auth-tabs-config.ts
 * @description Shared post-auth redirect-target computation for BOTH
 * `signin.astro` and `signup.astro` (HOS-959).
 *
 * Both pages render the same `AuthTabs` island and the tab switch inside it
 * is CLIENT-SIDE only (`history.replaceState`, no navigation) — so whichever
 * URL the visitor actually landed on, the island must be able to fully
 * drive EITHER tab, including its own OAuth submission. That means every
 * `.astro` entry point needs to compute both a sign-in AND a sign-up
 * redirect config, not just the one matching its own route. This helper is
 * the single source of that computation so the two pages don't hand-copy it
 * (and drift, the way the whole HOS-959 rewrite exists to prevent).
 *
 * `returnUrl`/`redirect` (a same-app relative path) and `callbackUrl` (a
 * server-validated ABSOLUTE cross-app URL, SPEC-182 — e.g. the admin panel)
 * both feed into the SAME post-OAuth destination, because OAuth
 * authenticates the browser immediately regardless of which tab was active.
 * Password-registration is the one path whose BROWSER destination is fixed at
 * `/auth/verify-email-sent/`: there is no session at submit time, since the API
 * requires email verification first. The caller's destination is not lost,
 * though — HOS-838 carries it in `verificationCallbackUrl`, which the API
 * stamps into the verification link. Because `autoSignInAfterVerification` is
 * enabled, following that link creates the session, so the callback can point
 * at a protected page directly.
 *
 * Every absolute URL this helper returns is built on the CONFIGURED site
 * origin (`siteUrl`), never on the request's own origin — see
 * {@link resolveSiteOrigin} for why that distinction is load-bearing rather
 * than cosmetic (HOS-1207).
 */

import type { AuthTabsSignInConfig, AuthTabsSignUpConfig } from '@/components/auth/AuthTabs.client';
import { validateCallbackUrl } from '@/lib/auth-callback';
import {
    buildAuthContinuePath,
    resolveSignInDestination,
    type SignInDestination
} from '@/lib/auth-continue';
import { resolveSafeReturnPath } from '@/lib/auth-redirect';
import type { SupportedLocale } from '@/lib/i18n';
import { buildConsentResumePath, isSignedOAuthRequest } from '@/lib/oauth-consent';
import { buildUrl } from '@/lib/urls';

/** Arguments for {@link resolveAuthTabsRedirectConfig}. */
export interface ResolveAuthTabsRedirectConfigArgs {
    /** The request URL (`Astro.url`) — read for `returnUrl`/`redirect`/`callbackUrl`. */
    readonly astroUrl: URL;
    /** Active locale, for building the `/auth/verify-email-sent/` URL and the returnPath fallback. */
    readonly locale: SupportedLocale;
    /** The web site origin, passed to `validateCallbackUrl`'s allowlist. */
    readonly siteUrl: string;
    /** The admin app origin, or `undefined` when not configured. */
    readonly adminUrl: string | undefined;
    /** Whether the app is running in production (gates dev-only hosts in the allowlist). */
    readonly isProduction: boolean;
}

/**
 * Resolves the origin every absolute URL in this module is anchored on.
 *
 * Returns the origin of the configured `siteUrl`.
 *
 * The `astroUrl.origin` branch is UNREACHABLE from the two real call sites and
 * is not a fallback anyone should count on. Both pages pass `getSiteUrl()`,
 * which resolves through `validateWebEnv()` — a `z.url()` `safeParse` that
 * THROWS on a malformed value, so a bad `siteUrl` has already failed the page
 * before this function runs. It is kept only because this function is pure and
 * its `siteUrl` is an ordinary argument a future caller could get wrong;
 * returning something beats throwing from a helper that promises an origin.
 *
 * If a build ever does reach it, that is not a graceful degradation: it is
 * precisely the value HOS-1207 is about, and the sign-up 403 is back.
 *
 * @param params.siteUrl - The configured site base URL.
 * @param params.astroUrl - The request URL, used only as a last resort.
 * @returns An absolute origin (`scheme://host[:port]`).
 */
function resolveSiteOrigin({
    siteUrl,
    astroUrl
}: {
    readonly siteUrl: string;
    readonly astroUrl: URL;
}): string {
    try {
        return new URL(siteUrl).origin;
    } catch {
        return astroUrl.origin;
    }
}

/**
 * Decides whether an already-allowlisted `callbackUrl` may be stamped into the
 * VERIFICATION EMAIL, as opposed to merely being redirected to by this browser.
 *
 * The two questions have different answers (HOS-1207, then NOSPEC
 * verify-email-admin-callback):
 *
 * - **Redirecting the browser** to any Hospeda-owned subdomain is safe, and
 *   `validateCallbackUrl` accepts every one of them on purpose — its rule 2 is
 *   explicitly not gated by environment. An EXISTING account bounced here by
 *   the admin guard must still go back to the admin panel after signing in.
 * - **Handing a URL to Better Auth** is an origin check against
 *   `trustedOrigins` (`HOSPEDA_SITE_URL` + `HOSPEDA_ADMIN_URL` +
 *   `HOSPEDA_EXTRA_TRUSTED_ORIGINS`). An origin outside that set makes Better
 *   Auth reject the ENTIRE sign-up with a 403, so no account is created.
 * - **Sending a NEW account to the admin panel** is useless: a fresh account
 *   has no admin permissions and lands on "no access". The verification link
 *   is only ever followed by a freshly registered account, so it must stay on
 *   the web site. That also satisfies the `trustedOrigins` check by
 *   construction, because the site origin is the same configured value the
 *   API reads.
 *
 * So the answer is narrowed to the site origin alone. Anything else (the admin
 * panel, other Hospeda subdomains, extra trusted origins the web app never
 * sees) only costs the caller its requested destination: it falls back to
 * `returnPath` and the person still registers.
 *
 * @param params.candidate - A URL that already passed `validateCallbackUrl`.
 * @param params.siteOrigin - The configured site origin.
 * @returns True when the candidate lives on the web site origin.
 */
function isVerificationCallbackUrl({
    candidate,
    siteOrigin
}: {
    readonly candidate: string;
    readonly siteOrigin: string;
}): boolean {
    try {
        return new URL(candidate).origin === siteOrigin;
    } catch {
        return false;
    }
}

/** Result of {@link resolveAuthTabsRedirectConfig}. */
export interface AuthTabsRedirectConfigResult {
    /** Safe same-app relative path (already through the open-redirect guard). */
    readonly returnPath: string;
    /** The validated cross-app `callbackUrl`, or `null` if absent/rejected. */
    readonly validatedCallbackUrl: string | null;
    /** Config for the `AuthTabs` island's sign-in tab. */
    readonly signInConfig: AuthTabsSignInConfig;
    /** Config for the `AuthTabs` island's sign-up tab. */
    readonly signUpConfig: AuthTabsSignUpConfig;
}

/**
 * Resolves the full redirect configuration `AuthTabs` needs for both tabs
 * from one request URL.
 *
 * @param params - {@link ResolveAuthTabsRedirectConfigArgs}
 * @returns {@link AuthTabsRedirectConfigResult}
 */
export function resolveAuthTabsRedirectConfig({
    astroUrl,
    locale,
    siteUrl,
    adminUrl,
    isProduction
}: ResolveAuthTabsRedirectConfigArgs): AuthTabsRedirectConfigResult {
    // `returnUrl` (canonical) / `redirect` (legacy alias) — a same-app
    // RELATIVE path. `returnUrl` wins when both are present.
    //
    // HOS-2184: when the API's OAuth provider sends an AI assistant's
    // authorization request here (signed `client_id`/`sig` query, no
    // `returnUrl`), the post-sign-in destination is the consent page carrying
    // that same request. The path is built here, never read from the query, so
    // it cannot point anywhere else.
    const oauthResumePath = isSignedOAuthRequest({ search: astroUrl.search })
        ? buildConsentResumePath({ locale, search: astroUrl.search })
        : '';
    const rawReturn =
        astroUrl.searchParams.get('returnUrl') ??
        astroUrl.searchParams.get('redirect') ??
        oauthResumePath;
    const returnPath = resolveSafeReturnPath({ rawReturn, locale });

    // SPEC-182: `callbackUrl` — an ABSOLUTE cross-origin URL (e.g. the admin
    // panel), validated against a strict server-side allowlist before being
    // honored. Takes precedence over `returnPath` as the authenticated
    // destination.
    const rawCallbackUrl = astroUrl.searchParams.get('callbackUrl') ?? '';
    const validatedCallbackUrl = rawCallbackUrl
        ? validateCallbackUrl({ url: rawCallbackUrl, siteUrl, adminUrl, isProduction })
        : null;

    // Every absolute URL built here is anchored on the CONFIGURED site
    // origin, never on `astroUrl.origin` (HOS-1207).
    //
    // TLS terminates at Cloudflare, so the request Astro actually receives
    // through the internal proxy is plain HTTP, and Astro does not honour
    // `x-forwarded-proto` — `astroUrl.origin` resolves to
    // `http://staging.hospeda.com.ar` on the VPS. That was harmless while
    // these values only drove browser redirects, which resolve either way.
    // It stopped being harmless when HOS-838 started sending one of them to
    // the API: Better Auth checks `callbackURL` against `trustedOrigins`
    // (derived from `HOSPEDA_SITE_URL`, an `https://` origin), and a scheme
    // mismatch rejects the WHOLE sign-up request with a 403 — no account is
    // created. `siteUrl` is that same configured value, so anchoring on it
    // is what makes the check pass by construction rather than by
    // environment coincidence.
    const siteOrigin = resolveSiteOrigin({ siteUrl, astroUrl });

    // HOS-3226: every authenticated landing goes through `/auth/continuar/`,
    // which applies the account's language and theme and then moves on to the
    // destination. It validates the destination again, because by then it is
    // query input once more.
    const continueHref = (destination: SignInDestination): string =>
        new URL(buildAuthContinuePath({ locale, destination }), siteOrigin).href;
    const internalDestination: SignInDestination = { kind: 'internal', path: returnPath };
    const destination = resolveSignInDestination({
        rawReturn,
        rawCallbackUrl,
        locale,
        siteUrl,
        adminUrl,
        isProduction
    });

    // The destination for anyone who ends up authenticated in THIS browser
    // session: sign-in credentials, or OAuth from either tab.
    const authenticatedTargetHref = continueHref(destination);

    // The one value in this result that leaves the browser and is CHECKED by
    // another service, so it answers a stricter question than the redirects
    // above — see `isVerificationCallbackUrl` (HOS-1207). `/auth/continuar/` is
    // always on the site origin, so `trustedOrigins` accepts it; an admin
    // destination still degrades to returnPath, because the brand-new account
    // that follows this link has no admin access.
    const verificationCallbackUrl = continueHref(
        validatedCallbackUrl &&
            isVerificationCallbackUrl({ candidate: validatedCallbackUrl, siteOrigin })
            ? destination
            : internalDestination
    );

    // `externalRedirect` is false even for an admin destination: the browser
    // goes to `/auth/continuar/` on this site first.
    const signInConfig: AuthTabsSignInConfig = {
        redirectTo: authenticatedTargetHref,
        externalRedirect: false
    };

    const signUpConfig: AuthTabsSignUpConfig = {
        // Password registration has no session at submit time, so the browser
        // still goes to the "check your inbox" page. The destination is not
        // lost any more, though: it travels in the verification email as
        // `verificationCallbackUrl` (HOS-838).
        redirectTo: new URL(buildUrl({ locale, path: 'auth/verify-email-sent' }), siteOrigin).href,
        // Where the verification link should land the user. Absolute on
        // purpose: Better Auth resolves a relative callback against the API
        // origin, which serves no pages. The API forwards this verbatim after
        // Better Auth has validated it against `trustedOrigins` — which is
        // why it is the one value narrowed to the site origin, rather than
        // `authenticatedTargetHref` (HOS-1207). Never the admin origin: the
        // person following this link is a brand-new account with no admin
        // access.
        verificationCallbackUrl,
        // OAuth registration DOES authenticate immediately, so — as of
        // HOS-959 — it shares the exact same destination as sign-in,
        // callbackUrl included.
        oauthRedirectTo: authenticatedTargetHref,
        oauthExternalRedirect: false
    };

    return { returnPath, validatedCallbackUrl, signInConfig, signUpConfig };
}
