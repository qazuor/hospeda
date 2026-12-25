/**
 * Middleware helper functions for route validation, locale extraction, and auth checks.
 * These pure functions are extracted for testability and separation of concerns.
 *
 * Route segment constants (PROTECTED_SEGMENTS, AUTH_SEGMENTS) come from `routes.ts`
 * rather than being hardcoded here so they have a single source of truth.
 */

import { getAuthSessionCookieNames } from '@repo/config';
import { buildSentryReportUri } from '@repo/utils';
import * as Sentry from '@sentry/astro';
import { ASTRO_RUNTIME_SCRIPT_HASHES } from './csp-astro-runtime-hashes';
import { SOFT_NAV_SCRIPT_HASHES } from './csp-soft-nav-script-hashes';
import { DEFAULT_LOCALE, isValidLocale, type SupportedLocale } from './i18n';
import { isLocaleValue } from './locale-preference';
import { webLogger } from './logger';
import { ALLOWED_REMOTE_HOSTS } from './media';
import {
    AUTH_SEGMENTS,
    CHANGE_PASSWORD_SEGMENT,
    LANGUAGE_NEUTRAL_PREFIXES,
    PROFILE_COMPLETION_BYPASS_ROLES,
    PROFILE_COMPLETION_REQUIRED_SESSION_OPTIONAL_SEGMENTS,
    PROFILE_COMPLETION_SEGMENT,
    PROTECTED_SEGMENTS,
    PUBLIC_REDIRECT_PATHS,
    SESSION_OPTIONAL_SEGMENTS,
    SET_PASSWORD_SEGMENT,
    STATIC_PREFIXES
} from './routes';

/**
 * Result of extracting a locale from a URL path.
 */
export interface LocaleExtractionResult {
    readonly locale: SupportedLocale | null;
    readonly restOfPath: string;
}

/**
 * A path segment shaped like a language tag — `fr`, `it`, `en-US`, `pt-BR`.
 *
 * This is what separates "the visitor asked for an unsupported language" from
 * "there is no locale segment here at all", and the two must be handled
 * differently: the first segment is replaced in one case and kept in the other.
 * Nothing else can tell them apart, because an unsupported locale and a route
 * segment are both just "not one of es/en/pt".
 *
 * Safe against the real routing table: every top-level segment the app serves
 * is a word (`alojamientos`, `destinos`, `eventos`, `mi-cuenta`, …), and none
 * is two letters. A future two-letter route segment would be swallowed by this
 * check — which is a reason to not create one, since it would collide with a
 * language tag for visitors regardless of what this function does.
 *
 * **That segment now exists: `/qr/` (HOS-981).** The warning above was right —
 * `qr` matches this pattern, so this function classifies it as an unsupported
 * LANGUAGE and returns a `restOfPath` with the `qr` REPLACED, which would send
 * `/qr/Live2345/` to `/es/Live2345/` and a 404. It was created anyway, because
 * the segment is printed on physical signs and cannot carry a locale.
 *
 * It is resolved OUTSIDE this function, by {@link isLanguageNeutralRoute} /
 * `LANGUAGE_NEUTRAL_PREFIXES`, which makes the middleware skip the locale
 * redirect for that prefix — so this pattern still matches `qr` and simply
 * never gets to act on it. Do NOT "fix" the collision by special-casing `qr`
 * here: the exemption is the fix, and narrowing this regex would change how
 * every unsupported two-letter language tag behaves for every visitor.
 *
 * The constraint the warning states still holds for anything new: a two-letter
 * top-level segment needs an entry in `LANGUAGE_NEUTRAL_PREFIXES`, or it is
 * silently eaten.
 */
const LOCALE_SHAPED_SEGMENT = /^[a-z]{2}(-[a-z]{2})?$/i;

/**
 * Extracts and validates locale from a URL path in the format "/{locale}/...".
 *
 * When the first segment is not a supported locale, whether it is dropped
 * depends on whether it *looks* like a locale. Dropping it unconditionally —
 * as this did until HOS-369 — silently ate the first segment of every
 * locale-less URL: `/destinos/colon/` redirected to `/es/colon/`, a 404, for
 * any visitor who typed the URL or followed a link written without the locale
 * prefix.
 *
 * @param params - Object containing the URL path string
 * @returns Extracted locale (or null if missing/invalid) and the remaining path
 *
 * @example
 * ```ts
 * extractLocaleFromPath({ path: '/es/alojamientos/' })
 * // => { locale: 'es', restOfPath: '/alojamientos/' }
 *
 * extractLocaleFromPath({ path: '/xx/foo/' })      // unsupported LOCALE
 * // => { locale: null, restOfPath: '/foo/' }      //   → segment replaced
 *
 * extractLocaleFromPath({ path: '/destinos/colon/' })   // no locale segment
 * // => { locale: null, restOfPath: '/destinos/colon/' } //   → path kept whole
 * ```
 */
export function extractLocaleFromPath({ path }: { path: string }): LocaleExtractionResult {
    if (!path || path === '/') {
        return { locale: null, restOfPath: path };
    }

    const trimmedPath = path.startsWith('/') ? path.slice(1) : path;
    const segments = trimmedPath.split('/');

    const potentialLocale = segments[0];
    if (!potentialLocale) {
        return { locale: null, restOfPath: path };
    }

    if (!isValidLocale(potentialLocale)) {
        // Not a locale at all — the path simply has no locale prefix. Keep it
        // whole, or the redirect loses its first segment and lands on a 404.
        if (!LOCALE_SHAPED_SEGMENT.test(potentialLocale)) {
            return { locale: null, restOfPath: path };
        }
        // Shaped like a locale but unsupported: the visitor asked for a
        // language we do not serve, so the segment is replaced, not kept.
        return { locale: null, restOfPath: `/${segments.slice(1).join('/')}` };
    }

    const restSegments = segments.slice(1);
    const restOfPath = restSegments.length > 0 ? `/${restSegments.join('/')}` : '/';

    return { locale: potentialLocale, restOfPath };
}

/**
 * Checks if a URL path is a protected route requiring authentication.
 * Protected routes match: `/{locale}/{protectedSegment}/...`
 *
 * @param params - Object containing the URL path string
 * @returns True if the path is protected
 *
 * @example
 * ```ts
 * isProtectedRoute({ path: '/es/mi-cuenta/perfil/' }) // true
 * isProtectedRoute({ path: '/es/alojamientos/' })     // false
 * ```
 */
export function isProtectedRoute({ path }: { path: string }): boolean {
    if (!path) {
        return false;
    }

    const trimmedPath = path.startsWith('/') ? path.slice(1) : path;
    const segments = trimmedPath.split('/');

    if (segments.length < 2) {
        return false;
    }

    if (!(PROTECTED_SEGMENTS as readonly string[]).includes(segments[1] ?? '')) {
        return false;
    }

    // HOS-1156: a handful of paths under a protected segment hold nothing but a
    // 301 to a public page. Gating those behind login makes an old bookmark ask
    // for an account in order to learn that its destination no longer needs one.
    // See `PUBLIC_REDIRECT_PATHS` for why the exemption is safe to grant only to
    // pages whose entire body is a redirect.
    const pathAfterLocale = `/${segments.slice(1).join('/')}`.replace(/\/$/, '');
    return !(PUBLIC_REDIRECT_PATHS as readonly string[]).some(
        (publicPath) =>
            pathAfterLocale === publicPath || pathAfterLocale.startsWith(`${publicPath}/`)
    );
}

/** A parsed emailed «Ver recibo» capability request. */
export interface ReceiptCapabilityRequest {
    /** The raw id segment, not yet validated (the handler answers a malformed one with a 404). */
    readonly receiptId: string;
    /** The path locale when it is a supported one; `null` when the segment is not a language. */
    readonly locale: SupportedLocale | null;
    /** Whether the path locale is a language this site does not serve. */
    readonly unsupportedLocale: boolean;
}

/**
 * Parses an emailed «Ver recibo» capability request (HOS-2765): the receipt page
 * carrying a `t` query param, whatever its value (empty and malformed included).
 *
 * The match is deliberately tolerant on the spelling so it can run BEFORE the
 * trailing-slash and locale redirects, which would otherwise copy `t` into a
 * `Location` header: the slash is optional and the locale segment may be missing or
 * unsupported. The caller normalizes the supported variants internally and answers an
 * unsupported locale with the same private 404. Exactly one segment follows
 * `recibos`; the list, other account pages and extra segments never match.
 *
 * @param params.path - The URL pathname.
 * @param params.search - The raw query string, with or without the leading `?`.
 * @returns The parsed request, or `null` when this is not a capability request.
 */
export function parseReceiptCapabilityRequest({
    path,
    search
}: {
    readonly path: string;
    readonly search: string;
}): ReceiptCapabilityRequest | null {
    if (!new URLSearchParams(search).has('t')) return null;
    // The SAME locale rule as the redirect step (`extractLocaleFromPath`): regional
    // tags (`en-US`) and uppercase (`EN`) count as unsupported languages here too, so
    // no spelling the locale redirect would rewrite can slip past this branch.
    const { locale, restOfPath } = extractLocaleFromPath({ path });
    const match = /^\/mi-cuenta\/recibos\/([^/]+)\/?$/.exec(restOfPath);
    if (!match) return null;
    return {
        receiptId: match[1] ?? '',
        locale,
        // A locale-shaped first segment that is not served is dropped by the extractor
        // (the rest differs from the path); a locale-less path is kept whole.
        unsupportedLocale: locale === null && restOfPath !== path
    };
}

/**
 * Checks if the given path is an authentication route.
 * Auth routes match: `/{locale}/{authSegment}/...`
 *
 * @param params - Object containing the URL path string
 * @returns True if the path is an auth route
 *
 * @example
 * ```ts
 * isAuthRoute({ path: '/es/auth/signin/' }) // true
 * isAuthRoute({ path: '/es/destinos/' })    // false
 * ```
 */
export function isAuthRoute({ path }: { path: string }): boolean {
    if (!path) {
        return false;
    }

    const trimmedPath = path.startsWith('/') ? path.slice(1) : path;
    const segments = trimmedPath.split('/');

    if (segments.length < 2) {
        return false;
    }

    return (AUTH_SEGMENTS as readonly string[]).includes(segments[1] ?? '');
}

/**
 * Checks if a URL path is a session-optional route.
 * These routes parse the session when available but do NOT require authentication.
 *
 * @param params - Object containing the URL path string
 * @returns True if the path wants session data without requiring it
 */
export function isSessionOptionalRoute({ path }: { path: string }): boolean {
    if (!path) {
        return false;
    }

    const trimmedPath = path.startsWith('/') ? path.slice(1) : path;
    const segments = trimmedPath.split('/');

    if (segments.length < 2) {
        return false;
    }

    return (SESSION_OPTIONAL_SEGMENTS as readonly string[]).includes(segments[1] ?? '');
}

/**
 * Checks if a URL path is a session-optional route that ALSO requires the
 * profile-completion guard to fire when the visitor is signed in (SPEC-113).
 *
 * Distinct from `isSessionOptionalRoute` so guests still pass through these
 * routes unhindered, but authenticated users with `profile_completed = false`
 * get bounced to `completar-perfil/` exactly like they would from a fully
 * protected route. See `PROFILE_COMPLETION_REQUIRED_SESSION_OPTIONAL_SEGMENTS`
 * for the segment list.
 *
 * @param params - Object containing the URL path string
 * @returns True if the path is in the completion-required session-optional list
 */
export function isProfileCompletionRequiredSessionOptionalRoute({
    path
}: {
    readonly path: string;
}): boolean {
    if (!path) {
        return false;
    }
    const trimmedPath = path.startsWith('/') ? path.slice(1) : path;
    const segments = trimmedPath.split('/');
    if (segments.length < 2) {
        return false;
    }
    return (PROFILE_COMPLETION_REQUIRED_SESSION_OPTIONAL_SEGMENTS as readonly string[]).includes(
        segments[1] ?? ''
    );
}

/**
 * Checks whether a URL path belongs to a route that deliberately lives outside
 * the `/{lang}/` tree, and must therefore not be 301-redirected into it.
 *
 * Unlike {@link isStaticAssetRoute} this does NOT bypass the middleware: it
 * suppresses the locale redirect and nothing else, so the trailing-slash
 * normalisation, the 404 rewrite and the security headers all still apply. A
 * language-neutral route that bypassed the pipeline would answer an unresolved
 * slug with a blank 404 body instead of the site's 404 page.
 *
 * @param params - Object containing the URL path string.
 * @returns True when the path must keep its locale-less form.
 */
export function isLanguageNeutralRoute({ path }: { readonly path: string }): boolean {
    if (!path) {
        return false;
    }

    for (const prefix of LANGUAGE_NEUTRAL_PREFIXES) {
        if (path.startsWith(prefix)) {
            return true;
        }
    }

    return false;
}

/**
 * Checks if a URL path is a static asset or system route that should bypass middleware.
 *
 * Bypasses:
 * - Internal Astro/Vite routes starting with `/_`
 * - Common static file extensions (images, fonts, CSS, JS, etc.)
 * - Well-known static files (robots.txt, sitemap.xml, etc.)
 * - API routes (handled separately)
 * - Astro error pages (/404, /500)
 *
 * @param params - Object containing the URL path string
 * @returns True if middleware should skip this path
 */
export function isStaticAssetRoute({ path }: { path: string }): boolean {
    if (!path) {
        return false;
    }

    // Internal Astro/Vite paths and API routes (except server islands which need session parsing)
    if (path.startsWith('/_') && !path.startsWith('/_server-islands/')) {
        return true;
    }

    for (const prefix of STATIC_PREFIXES) {
        if (path.startsWith(prefix)) {
            return true;
        }
    }

    /**
     * Common static asset extensions served from /public/, plus file-extension
     * endpoints (e.g. `*.json.ts`). These must skip middleware so the
     * trailing-slash enforcement below does not 301-redirect them to a
     * `/path/` form that Astro never resolves for file-extension routes.
     * `md` is deliberately NOT here (HOS-962): a bypass skips every guard
     * this middleware applies, for ANY path with the extension. The Markdown
     * twins run the full pipeline and are exempted from the trailing-slash
     * redirect alone, by an exact matcher (`isMarkdownTwinPath`).
     */
    const staticExtensions =
        /\.(ico|png|jpg|jpeg|webp|svg|gif|css|js|woff2?|ttf|eot|xml|txt|pdf|json)$/i;
    if (staticExtensions.test(path)) {
        return true;
    }

    const staticFiles = ['/favicon.ico', '/robots.txt', '/sitemap.xml'];
    if (staticFiles.includes(path)) {
        return true;
    }

    /** Error pages rendered internally by Astro (404.astro, 500.astro). */
    if (path === '/404' || path === '/500' || path === '/404/' || path === '/500/') {
        return true;
    }

    return false;
}

/**
 * Checks if a URL path is a Server Island request.
 * Server Islands use the `/_server-islands/` prefix in Astro 5.
 *
 * @param params - Object containing the URL path string
 * @returns True if this is a Server Island request
 */
export function isServerIslandRoute({ path }: { path: string }): boolean {
    return !!path && path.startsWith('/_server-islands/');
}

/** URL prefix of Astro's on-demand image transform endpoint. */
export const IMAGE_ENDPOINT_PREFIX = '/_image';

/**
 * `Cache-Control` applied to `/_image` responses (HOS-160 lever C). The
 * `@astrojs/node` adapter only auto-caches physical `dist/client/_astro/*`
 * files, so this dynamic endpoint would otherwise re-run a Sharp transform and
 * be re-fetched on every request. A year-long immutable cache is safe because
 * the transformed output is content-addressed by the query string (`href` +
 * `w`/`h` + `f`ormat), and the local `astro:assets` sources served through
 * `/_image` are themselves content-hashed (remote images use a raw `<img>` per
 * the web styleguide, so they never reach this endpoint).
 */
export const IMAGE_ENDPOINT_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/**
 * Checks if a URL path targets Astro's on-demand image endpoint (`/_image`).
 *
 * @param params - Object containing the URL path string
 * @returns True for `/_image` requests
 */
export function isImageEndpointRoute({ path }: { path: string }): boolean {
    return !!path && path.startsWith(IMAGE_ENDPOINT_PREFIX);
}

// `buildLoginRedirect` now lives in the client-safe `./auth-redirect` module so
// React islands can use it without dragging this server-only module (logger,
// Sentry, process.env) into the browser bundle. Re-exported here so existing
// server consumers keep importing it from `middleware-helpers` unchanged.
export { buildLoginRedirect } from './auth-redirect';

/**
 * Builds a redirect URL for an invalid or missing locale, defaulting to the default locale.
 *
 * The query string is carried over, which is what the other three redirect
 * builders in the middleware already do (Steps 3, 3.1 and 3.2 all append
 * `context.url.search`). This one did not, and the omission was silent: a
 * campaign link to `hospeda.com.ar/?utm_source=newsletter` landed on a bare
 * `/es/` with the parameters stripped, so the attribution was lost before the
 * first pageview was captured. Nothing errored and the page rendered fine,
 * which is how it survived in production.
 *
 * @param params.restOfPath - The remaining path after the (invalid) locale segment
 * @param params.search - The URL's query string including its leading `?`, as
 *   given by `URL.search` — pass it straight through. Empty string for a
 *   query-less URL, which is why it defaults to `''` rather than being required.
 * @returns Absolute path prefixed with DEFAULT_LOCALE, query string preserved
 *
 * @example
 * ```ts
 * buildLocaleRedirect({ restOfPath: '/alojamientos/' })
 * // => '/es/alojamientos/'
 *
 * buildLocaleRedirect({ restOfPath: '/', search: '?utm_source=newsletter' })
 * // => '/es/?utm_source=newsletter'
 * ```
 */
export function buildLocaleRedirect({
    restOfPath,
    search = ''
}: {
    restOfPath: string;
    search?: string;
}): string {
    const normalizedPath = restOfPath.startsWith('/') ? restOfPath : `/${restOfPath}`;
    return `/${DEFAULT_LOCALE}${normalizedPath}${search}`;
}

/** Redirect statuses Astro's `context.redirect` accepts. */
export type RedirectStatus = 300 | 301 | 302 | 303 | 304 | 307 | 308;

/** Input of {@link buildRedirectResponse}. */
export interface BuildRedirectResponseInput {
    /**
     * The Astro context (only `redirect` is used). Passed whole, not as a bare
     * `context.redirect`, so the method keeps its receiver.
     */
    readonly context: {
        readonly redirect: (location: string, status?: RedirectStatus) => Response;
    };
    /** Redirect target, query string included when the caller copied one. */
    readonly location: string;
    /** HTTP status of the redirect (301, 302, 308 ...). */
    readonly status: RedirectStatus;
}

/**
 * Builds a redirect and, when its `Location` carries a query string, marks it
 * `Cache-Control: no-store` (HOS-2359, owner decision OD-6).
 *
 * Why: three middleware redirects copy the visitor's query into `Location`
 * (trailing slash, legacy aliases, locale). A cached redirect would replay one
 * visitor's `?utm_*` (or any other parameter) to every later visitor of the same
 * URL, misattributing their visit. A query-less redirect is identical for
 * everyone and keeps its default caching.
 *
 * The response still comes from Astro's own `context.redirect`, so its status and
 * `Location` semantics are unchanged; only the header is added.
 *
 * @param input - See {@link BuildRedirectResponseInput}
 * @returns The redirect response
 */
export function buildRedirectResponse({
    context,
    location,
    status
}: BuildRedirectResponseInput): Response {
    const response = context.redirect(location, status);
    if (location.includes('?')) {
        response.headers.set('Cache-Control', 'no-store');
    }
    return response;
}

/** Input of {@link buildLanguageRedirect}. */
export interface BuildLanguageRedirectInput {
    /** The Astro context (only `redirect` is used). */
    readonly context: BuildRedirectResponseInput['context'];
    /** Target URL, query string included. */
    readonly location: string;
    /** Whether the answer depends on the visitor's headers (the `/` redirect). */
    readonly variesByVisitor?: boolean;
}

/**
 * Builds a 302 whose target depends on who is asking (HOS-3226): the root's
 * visitor language, or the language saved on an account. Never storable, so no
 * cache can replay one person's language to the next.
 *
 * @param input - See {@link BuildLanguageRedirectInput}
 * @returns The redirect response
 */
export function buildLanguageRedirect({
    context,
    location,
    variesByVisitor = false
}: BuildLanguageRedirectInput): Response {
    const response = context.redirect(location, 302);
    response.headers.set('Cache-Control', 'private, no-store');
    if (variesByVisitor) response.headers.set('Vary', 'Accept-Language, Cookie');
    return response;
}

/**
 * User information parsed from session cookie.
 */
export interface SessionUser {
    readonly id: string;
    readonly name: string;
    readonly email: string;
    /**
     * Every role the user holds (USER, HOST, VENUE_OWNER, ADMIN, ...).
     *
     * HOS-296 replaced the former single `role` scalar with this set: one
     * account can wear several hats at once and there is deliberately NO
     * derived "primary role". Resolved per request by `actorMiddleware` and
     * read from `GET /api/v1/public/auth/me` (`data.actor.roles`) — Better
     * Auth's `get-session` no longer carries any role at all, because
     * `users.role` was dropped and `additionalFields` is a plain column
     * mapping (spec §7.1, OQ-4).
     *
     * Empty only when the payload was unexpectedly malformed; consumers must
     * treat that as the lowest-privilege case (no host, venue, or experience access).
     */
    readonly roles: readonly string[];
    /**
     * Every granular permission the actor holds, from the same `/auth/me`
     * payload as `roles`.
     *
     * Roles are NOT a substitute for this (HOS-374 OQ-1): the "trusted editor"
     * is two per-user grants in `user_permission` (`*_PUBLISH_OWN`,
     * `*_DELETE_OWN`) on the plain `EDITOR` role, deliberately not a role of
     * its own. Any gate that must tell a plain editor from a trusted one — the
     * publish and delete controls in `/mi-cuenta`, which are ABSENT rather
     * than disabled for a plain editor (OQ-3) — can only ask this set.
     *
     * Empty when the payload was malformed; consumers must treat that as the
     * lowest-privilege case, exactly like `roles`.
     */
    readonly permissions: readonly string[];
    /**
     * Avatar URL from the actor (`users.image`, mirrored onto `Actor.image`
     * by `actorMiddleware`). `null` when the user has no avatar. Without this,
     * server-rendered surfaces (header, account dashboard) cannot show the
     * avatar and fall back to initials forever (BETA-32).
     */
    readonly image: string | null;
    /**
     * SPEC-239 T-041: Force-password-change flag.
     * `true` when the user was provisioned with a server-generated password
     * (venue/experience owner accounts) and must rotate it before using protected
     * routes. Mirrors `users.mustChangePassword`.
     *
     * HOS-296: read from `data.actor.mustChangePassword` on the SAME
     * `/auth/me` response as everything else. It briefly required a second,
     * parallel `get-session` request — the flag was a Better Auth
     * `additionalField` and nothing else exposed it — until `actorMiddleware`
     * started forwarding it onto the actor. Note the `/auth/me` payload ALSO
     * carries a top-level `passwordChangeRequired`; that is a DIFFERENT flag
     * (`adminInfo`-scoped, computed only for actors with `ACCESS_PANEL_ADMIN`)
     * and is NOT a substitute — it is always false for the venue/experience owners
     * this gate exists for.
     */
    readonly mustChangePassword: boolean;
    /**
     * Whether this account owns a `host_trades` directory listing (H-158).
     *
     * Rides on the SAME `/auth/me` response as everything else here, and that
     * is the whole point. It cannot be derived from `roles` or `permissions` —
     * an approved provider is an ordinary account with no role change and no
     * `HOST_TRADE_*` permission (HOS-278 AC-7) — so the account sidebar
     * briefly asked `GET /host-trades/mine` from `AccountLayout` instead. That
     * layout wraps 123 pages, so it added a blocking round-trip (~36 ms
     * measured) to every `/mi-cuenta/*` render, for a question none of them
     * were about. Reading it off the session costs nothing.
     *
     * Defaults to `false` on a malformed payload, matching `roles` and
     * `permissions`: the lowest-privilege reading is a missing nav entry, and
     * the panel it points at is authorised server-side by row ownership
     * regardless of what this flag says.
     */
    readonly ownsHostTradeListing: boolean;
    /**
     * The web language saved on the account, or `null` when none was ever
     * chosen (HOS-3226). Top-level in the `/auth/me` payload.
     */
    readonly languageWeb: SupportedLocale | null;
    /**
     * Whether the account owns a LIVE (not revoked, not deleted) partner
     * listing (HOS-2551), from the top-level `ownsPartner` of `/auth/me`. Same
     * reasoning and same fail-closed default as `ownsHostTradeListing`.
     */
    readonly ownsPartner: boolean;
    /**
     * Set when an operator is inside this customer's account (HOS-354), from the
     * top-level `actingAs` of `/auth/me`. Everything else here is then the
     * CUSTOMER's, so the personal gates (password, profile completion) do not apply.
     */
    readonly actingAs?: { readonly expiresAt: string };
}

/**
 * Profile completion flags for a given user.
 * Returned by GET /api/v1/protected/profile/status (SPEC-113 T-113-06).
 */
export interface ProfileStatus {
    readonly profileCompleted: boolean;
    readonly setPasswordPrompted: boolean;
    readonly hasOAuthAccount: boolean;
    readonly hasCredentialAccount: boolean;
    readonly canChooseNewsletter?: boolean;
    /** Whether the terms were already accepted, when claiming the account (HOS-354). */
    readonly termsAccepted?: boolean;
}

/**
 * Middleware-specific API URL resolver that reads from process.env.
 * Uses process.env instead of import.meta.env because middleware runs
 * at request time on the server, where import.meta.env may not be
 * populated for all variables in SSR contexts.
 */
function getMiddlewareApiUrl(): string {
    if (typeof process !== 'undefined') {
        const url = process.env.HOSPEDA_API_URL || process.env.PUBLIC_API_URL;
        if (!url) {
            throw new Error(
                '[web middleware] Neither HOSPEDA_API_URL nor PUBLIC_API_URL is configured'
            );
        }
        return url.replace(/\/$/, '');
    }
    throw new Error('[web middleware] process is not available to read API URL');
}

/**
 * Validates a session by calling `GET /api/v1/public/auth/me` and returns the
 * parsed user, or `null` when the visitor is not authenticated.
 *
 * The cookie header is forwarded as-is so the API's auth + actor middleware
 * can resolve the session from Better Auth's own session cookie.
 *
 * **HOS-296 — why `/auth/me` and not `get-session`.** `users.role` was
 * dropped, so Better Auth's `additionalFields` (a plain column mapping) has
 * no role to expose and `get-session` carries none at all. The role SET is
 * resolved per request by `actorMiddleware` and served on the actor, exactly
 * like billing entitlements (spec §7.1, OQ-4 actor-only). This SUBSTITUTES
 * the previous per-request `get-session` call — it does not add one.
 *
 * **The 200-with-a-guest-actor trap.** `/auth/me` is declared
 * `options: { skipAuth: true }`, so an absent/expired/invalid session gets a
 * **200 response carrying a guest actor**, never a 401. `response.ok` is
 * therefore NOT an authentication signal: the payload's `isAuthenticated`
 * flag is. Gating on `ok` alone would let every anonymous visitor through as
 * a signed-in user.
 *
 * @param params.cookieHeader - Raw `Cookie` request header value (or null).
 * @returns Parsed user data, or null if the session is missing or invalid.
 */
export async function parseSessionUser({
    cookieHeader
}: {
    readonly cookieHeader: string | null;
}): Promise<SessionUser | null> {
    if (!cookieHeader) {
        return null;
    }

    // HOS-254: resolve the API URL defensively. `getMiddlewareApiUrl()` throws
    // when neither HOSPEDA_API_URL nor PUBLIC_API_URL is set, and this call
    // sits OUTSIDE the try/catch that guards the fetch below. `parseSessionUser`
    // is now reached directly from public, unauthenticated MercadoPago-return
    // pages (checkout/index.astro, checkout/failure.astro) that have no local
    // try/catch, so a config-drift throw here would surface a 500 at a
    // payment-critical moment. Fail safe to an anonymous session instead, so
    // `resolveSubscriptionPlansPath` maps null → the tourist plans page.
    let apiUrl: string;
    try {
        apiUrl = getMiddlewareApiUrl();
    } catch {
        webLogger.warn(
            '[middleware] API URL not configured; treating session as anonymous (parseSessionUser)'
        );
        return null;
    }

    // Instrument the session round-trip so we can measure p50/p95 in Sentry
    // and decide whether server-side session caching (SPEC-111 §4.3
    // candidate) is worth the architectural cost. Span is a no-op when
    // Sentry is not initialized (PUBLIC_SENTRY_DSN unset).
    return Sentry.startSpan(
        {
            name: 'web.middleware.parseSessionUser',
            op: 'http.client',
            attributes: {
                'http.url': `${apiUrl}/api/v1/public/auth/me`,
                'http.method': 'GET'
            }
        },
        async (span) => {
            try {
                const response = await fetch(`${apiUrl}/api/v1/public/auth/me`, {
                    headers: {
                        cookie: cookieHeader
                    }
                });

                span?.setAttribute('http.response.status_code', response.status);

                if (!response.ok) {
                    return null;
                }

                // Shape of `GET /api/v1/public/auth/me` — see
                // `apps/api/src/routes/auth/me.ts` and `AuthMeResponseSchema`
                // in `@repo/schemas`. Declared locally (rather than imported)
                // to keep the middleware bundle free of the schema package;
                // every field is optional so a shape change degrades to the
                // lowest-privilege case instead of throwing.
                const data = (await response.json()) as {
                    data?: {
                        actor?: {
                            id?: string;
                            name?: string;
                            email?: string;
                            image?: string;
                            // HOS-296: the role SET, resolved per request by
                            // `actorMiddleware` from `user_role`. Replaces the
                            // former `role` scalar, which no longer exists in
                            // any payload.
                            roles?: readonly string[];
                            // HOS-374: the granular permission set. Already on
                            // this payload — `/auth/me` returns the full set
                            // deliberately ("needed for client-side feature
                            // gating", see `apps/api/src/routes/auth/me.ts`) —
                            // the middleware simply discarded it until now.
                            permissions?: readonly string[];
                            // SPEC-239 venue/experience-owner password gate. Lives on
                            // the actor since HOS-296 — see `SessionUser`.
                            mustChangePassword?: boolean;
                        };
                        isAuthenticated?: boolean;
                        // H-158: top-level, NOT on the actor — computed by the
                        // `/auth/me` handler for authenticated callers only,
                        // exactly like `passwordChangeRequired`. Keeping it off
                        // the actor keeps the lookup out of every other
                        // authenticated API request.
                        ownsHostTradeListing?: boolean;
                        // HOS-2551: same placement as the flag above.
                        ownsPartner?: boolean;
                        // HOS-3226: same placement; `null` = never chosen.
                        languageWeb?: string | null;
                        actingAs?: { readonly expiresAt?: string } | null;
                    };
                };

                // `/auth/me` is `skipAuth`, so an invalid session yields
                // 200 + a guest actor. `isAuthenticated` is the ONLY reliable
                // signal — see this function's JSDoc.
                const actor = data?.data?.actor;
                if (data?.data?.isAuthenticated !== true || !actor?.id) {
                    return null;
                }

                return {
                    id: actor.id,
                    name: actor.name || '',
                    email: actor.email || '',
                    roles: Array.isArray(actor.roles)
                        ? actor.roles.filter((role): role is string => typeof role === 'string')
                        : [],
                    // Same defensive shape as `roles`: a malformed payload
                    // yields an EMPTY set, never a partial one, so every gate
                    // built on it fails closed rather than granting something
                    // the actor may not hold.
                    permissions: Array.isArray(actor.permissions)
                        ? actor.permissions.filter(
                              (permission): permission is string => typeof permission === 'string'
                          )
                        : [],
                    image: typeof actor.image === 'string' ? actor.image : null,
                    // Fail-open on anything but an explicit `true`, matching
                    // the gate's own "if the flag is missing/false, pass
                    // through" semantics.
                    mustChangePassword: actor.mustChangePassword === true,
                    // Explicit `true` only, like every other flag here: an
                    // absent or malformed value reads as "no listing", which
                    // hides a nav entry rather than advertising a panel the
                    // account may not own.
                    ownsHostTradeListing: data?.data?.ownsHostTradeListing === true,
                    ownsPartner: data?.data?.ownsPartner === true,
                    // HOS-354: inside a customer's account the saved language is
                    // the customer's, and the page belongs to the operator.
                    languageWeb:
                        !data?.data?.actingAs && isLocaleValue(data?.data?.languageWeb)
                            ? data.data.languageWeb
                            : null,
                    ...(data?.data?.actingAs?.expiresAt
                        ? { actingAs: { expiresAt: data.data.actingAs.expiresAt } }
                        : {})
                };
            } catch {
                span?.setStatus({ code: 2, message: 'internal_error' });
                webLogger.warn('[middleware] Failed to validate session against the auth API');

                return null;
            }
        }
    );
}

/**
 * Better Auth session cookie names this deployment writes.
 *
 * The name is `<cookiePrefix>.session_token`, and the prefix is per deployment
 * (HOS-955): staging (`HOSPEDA_DEPLOY_ENV=preview`) uses its own so it cannot
 * clobber production's cookie on the shared `hospeda.com.ar` domain. The API
 * sets `advanced.cookiePrefix` from the same `@repo/config` resolver, so both
 * sides always agree. With `useSecureCookies` on (`NODE_ENV=production`) Better
 * Auth adds the `__Secure-` prefix, so both forms are returned.
 *
 * Only this deployment's names count: a production cookie reaching a staging
 * host (or the reverse) is deliberately NOT recognized.
 *
 * @returns The plain and `__Secure-` session-token cookie names.
 */
function getSessionCookieNames(): readonly string[] {
    const deployEnv =
        typeof process !== 'undefined' && process.env ? process.env.HOSPEDA_DEPLOY_ENV : undefined;
    return getAuthSessionCookieNames({ deployEnv });
}

/**
 * Checks whether a raw `Cookie` request header carries a Better Auth session
 * cookie, WITHOUT validating the session (no network call).
 *
 * This is a cheap, synchronous presence check — it does not confirm the
 * session is still valid server-side. It exists specifically for contexts
 * that must not call `parseSessionUser` / `get-session` per request (e.g.
 * `server:defer` Server Islands — see `NextEventsSection.astro`), because
 * that round-trip on every page view floods the API's `auth` rate-limit
 * bucket (the bug fixed by removing the per-page-view session parse in
 * `middleware.ts` Step 2). A visitor with an EXPIRED session cookie will
 * still test positive here; callers that gate a single bulk API call on this
 * check accept that trade-off (one 401 that gracefully falls back, not an
 * N+1) — see the call site for details.
 *
 * @param cookieHeader - Raw `Cookie` request header value (or `null`)
 * @returns `true` if a recognized session cookie name is present
 *
 * @example
 * ```ts
 * requestHasSessionCookie('better-auth.session_token=abc; theme=dark') // true
 * requestHasSessionCookie('theme=dark') // false
 * requestHasSessionCookie(null) // false
 * ```
 */
export function requestHasSessionCookie(cookieHeader: string | null): boolean {
    if (!cookieHeader) {
        return false;
    }

    const sessionCookieNames = getSessionCookieNames();
    return cookieHeader.split(';').some((pair) => {
        const separatorIndex = pair.indexOf('=');
        const name = (separatorIndex === -1 ? pair : pair.slice(0, separatorIndex)).trim();
        return sessionCookieNames.includes(name);
    });
}

/**
 * Derives the Umami origin from `PUBLIC_UMAMI_SCRIPT_URL` for the CSP.
 *
 * Only `http:` and `https:` URLs yield an origin; an absent, blank,
 * unparseable or other-scheme value yields `null` so no source is added.
 *
 * @param params - Object with the raw script URL
 * @returns The bare origin (no path), or `null` when none can be derived
 */
export function resolveUmamiOrigin({
    scriptUrl
}: {
    readonly scriptUrl?: string | null;
}): string | null {
    const trimmed = scriptUrl?.trim();
    if (!trimmed) return null;
    try {
        const url = new URL(trimmed);
        return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
    } catch {
        return null;
    }
}

/**
 * Builds the `frame-ancestors` directive (HOS-2347).
 *
 * Prod lets nobody frame the page except the Umami origin, whose heatmap view
 * embeds it; dev also allows `'self'` for Astro's ClientRouter iframe. With no
 * source at all it is `'none'`, since `'none'` cannot be combined with one.
 *
 * @param params - Object with the dev flag and the Umami origin (or `null`)
 * @returns The full `frame-ancestors ...` directive
 */
export function buildFrameAncestors({
    isDev,
    umamiOrigin
}: {
    readonly isDev: boolean;
    readonly umamiOrigin: string | null;
}): string {
    const sources = [isDev ? "'self'" : null, umamiOrigin].filter(
        (source): source is string => source !== null
    );
    return sources.length > 0 ? `frame-ancestors ${sources.join(' ')}` : "frame-ancestors 'none'";
}

/**
 * Builds a Content-Security-Policy header value using a content-hash-based
 * script policy and a plain `'unsafe-inline'` style policy.
 *
 * SPEC-047: `script-src` deliberately omits `'unsafe-inline'`. Every inline
 * `<script>` the app emits is allowed by the `sha256` of its own content,
 * computed per response by `collectCspHashes()` and passed in here.
 * `scripts/check-no-inline-nonce.sh` guards the other half of the contract: no
 * `.astro` source may reintroduce a `nonce` attribute. (`style-src` no longer
 * follows this rule, see HOS-2576 below.)
 *
 * HOS-369 WB0-1 (spec §5.13 / D-9) replaced the previous per-request nonce.
 * Cloudflare caches headers with the body, so a nonce survives into the cache
 * and becomes a static, publicly readable token for the whole TTL — anyone can
 * `GET` the page, read it and reuse it. A hash is derived from the content, so
 * header and body cannot desynchronize, cached or not.
 *
 * That migration also forced `'strict-dynamic'` OUT of `script-src`. With
 * `'strict-dynamic'` present browsers ignore `'self'` and every host source,
 * allowing ONLY nonce/hash-tagged scripts — and a hash cannot match an external
 * `<script src>` unless the tag carries an `integrity` attribute (CSP3
 * external-hash matching), which Astro does not emit. Without it, every
 * `/_astro/*.js` island bundle would be blocked. Externals are therefore
 * covered by `'self'`, which is what Astro's own hash-based CSP does too.
 * Net posture: STRONGER against injected inline scripts (an attacker cannot
 * forge the hash of their own payload, whereas a cached nonce can simply be
 * read and reused), weaker only against an injected external script served
 * from our own origin.
 *
 * HOS-91: in `astro dev`, Vite injects component CSS as unhashed `<style>`
 * tags client-side, and Astro 7's ClientRouter re-injects them on every
 * soft-navigation. A hash-enforcing `style-src` blocks all of them (confirmed:
 * 20/20 soft-nav `<style>` tags had `.sheet === null`), so pages rendered
 * unstyled after any client-side nav until a full reload. That was first
 * fixed for dev only; since HOS-2576 dev and prod share the same plain
 * `'unsafe-inline'` `style-src`.
 *
 * HOS-2576: `style-src` is `'self' https://fonts.googleapis.com 'unsafe-inline'`
 * in EVERY environment, so Astro can inline small stylesheets
 * (`build.inlineStylesheets: 'auto'`) and cut render-blocking requests. A soft
 * navigation keeps the ORIGIN page's policy while injecting the DESTINATION
 * page's inline `<style>` blocks, and a build-time union of style hashes (like
 * HOS-807 does for scripts) measured about 220 distinct blocks, roughly +12 KB
 * on every CSP header. Per the CSP3 rule (HOS-91), `style-src` must therefore
 * carry NO hash and NO nonce, otherwise browsers ignore `'unsafe-inline'`.
 * Scripts are unaffected and stay hash-based.
 *
 * HOS-807: `script-src` also carries the build-time union of EVERY page's
 * inline-script hashes (`softNavScriptHashes`, from
 * `csp-soft-nav-script-hashes.ts`), so a `<ClientRouter />` soft navigation —
 * which keeps the origin page's policy in force — never blocks an inline
 * script the destination page brings. The response's own hashes stay too: a
 * render-time script that cannot be in the union still runs on a direct load.
 *
 * @param params - Object with the response's inline script hash sources,
 *   the soft-nav union (defaults to the build's), optional API URL, optional
 *   Sentry report URI, and dev-mode flag
 * @returns Formatted CSP directive string
 */
export function buildCspHeader({
    scriptHashes,
    softNavScriptHashes = SOFT_NAV_SCRIPT_HASHES,
    apiUrl,
    sentryReportUri,
    sentryTunnelEnabled = false,
    umamiScriptUrl,
    isDev = false
}: {
    /** `sha256-…` tokens (unquoted) for every inline `<script>` in the response. */
    readonly scriptHashes: readonly string[];
    /**
     * `sha256-…` tokens (unquoted) for every inline `<script>` ANY page of the
     * build can emit (HOS-807). Defaults to the build-time union.
     */
    readonly softNavScriptHashes?: readonly string[];
    readonly apiUrl?: string;
    readonly sentryReportUri?: string | null;
    readonly sentryTunnelEnabled?: boolean;
    /**
     * `PUBLIC_UMAMI_SCRIPT_URL` (HOS-2119). Its ORIGIN is allowed in `script-src`
     * (the tracker `<script src>`) and `connect-src` (the tracker POST). Absent
     * or unparseable, no Umami origin is added.
     */
    readonly umamiScriptUrl?: string;
    readonly isDev?: boolean;
}): string {
    const validApiUrl = apiUrl && apiUrl.trim().length > 0 ? apiUrl.trim() : null;

    // Hash sources are emitted quoted, space-separated, and only when present —
    // an empty response (or the vestigial prerendered path) must not leave a
    // dangling separator in the directive.
    const toSourceList = (hashes: readonly string[]): string =>
        hashes.length > 0 ? ` ${hashes.map((hash) => `'${hash}'`).join(' ')}` : '';
    // HOS-798: Astro's own client-runtime snippets are hash-allowed on EVERY
    // response, not just on the ones whose body happens to carry them. A
    // `<ClientRouter />` soft navigation keeps the ORIGIN page's policy in force
    // while injecting the DESTINATION page's inline scripts, so a runtime the
    // origin never needed is blocked — which left every `client:only` island
    // (the CTA on /publicar/, every Leaflet map) unrendered until a reload.
    // Deduplicated because `collectCspHashes` legitimately finds these in the
    // bodies that do use them. See `csp-astro-runtime-hashes.ts` for why this is
    // safe, and why it does NOT cover `server:defer`.
    // HOS-807: the same reasoning for the app's OWN inline scripts — the
    // build-time union of every page's, so the chips, sticky header, partial
    // swap, /destinos/ filter, map controls and detail widgets survive a soft
    // navigation. See `csp-soft-nav-script-hashes.ts`.
    const scriptHashSources = toSourceList([
        ...new Set([...scriptHashes, ...ASTRO_RUNTIME_SCRIPT_HASHES, ...softNavScriptHashes])
    ]);

    // Remote image hosts mirror `ALLOWED_REMOTE_HOSTS` (single source of truth
    // shared with `astro.config.mjs` `image.remotePatterns` and the SSRF guard
    // `isAllowedRemoteHost()`). Adding a new host there auto-flows into CSP.
    // `localhost` is dropped since CSP host-source matching does not apply to
    // it; non-HTTPS hosts only matter in dev where img-src isn't enforced.
    const remoteImgHosts = ALLOWED_REMOTE_HOSTS.filter((h) => h !== 'localhost')
        .map((h) => `https://${h}`)
        .join(' ');

    // OAuth avatar hosts. Better Auth stores the provider-returned picture URL
    // on `user.image`, and `@repo/auth-ui` renders it via plain `<img>`. These
    // are NOT image-content hosts that flow through Astro <Image>, so they do
    // not belong in `ALLOWED_REMOTE_HOSTS` (which doubles as the SSRF guard for
    // server-side image fetches). Keep them as a separate explicit list:
    //   - lh3.googleusercontent.com  → Google OAuth picture
    //   - platform-lookaside.fbsbx.com → Facebook OAuth picture (Graph CDN)
    const oauthAvatarHosts =
        'https://lh3.googleusercontent.com https://platform-lookaside.fbsbx.com';

    // HOS-1022: YouTube's static poster-thumbnail host. Used by the
    // accommodation `/fotos` sub-page (`img.youtube.com/vi/<id>/maxresdefault.jpg`
    // + `hqdefault.jpg` fallback — see `getYoutubePosterUrl()` in
    // `@/lib/video-embed`) as a plain `<img src>`, never through Astro's
    // `getImage()`, so — like the OAuth avatar hosts above — it does NOT belong
    // in `ALLOWED_REMOTE_HOSTS` (that list doubles as the SSRF guard for
    // server-side image fetches, which this isn't). Vimeo and Dailymotion have
    // no equivalent free, predictable static-thumbnail URL (only an oEmbed API
    // round-trip would give one), so only YouTube's poster host is added here.
    const videoPosterImgHosts = 'https://img.youtube.com';

    // HOS-2184: logo hosts of the AI assistants that connect over OAuth. The
    // consent page (`OAuthConsent.client.tsx`) renders the client's own
    // `logo_uri` as a plain `<img>`, never fetched server-side, so like the
    // hosts above it stays out of `ALLOWED_REMOTE_HOSTS`. Only hosts confirmed
    // from a client's published metadata are listed:
    //   - persistent.oaistatic.com → ChatGPT (`https://chatgpt.com/oauth/client.json`)
    // Any other client's logo is blocked here, and the consent page hides an
    // image that fails to load, so it never renders broken.
    const assistantClientLogoHosts = 'https://persistent.oaistatic.com';

    // HOS-2119: Umami is served from its own first-party subdomain (not a relay
    // path), so `'self'` does not cover it. The browser loads `<origin>/app.js`
    // (script-src) and the tracker POSTs to `<origin>/api/v` (connect-src). The
    // tag has no inline body, so no script hash is needed. The origin is derived
    // from `PUBLIC_UMAMI_SCRIPT_URL`, never hardcoded; when unset nothing is added.
    const umamiOrigin = resolveUmamiOrigin({ scriptUrl: umamiScriptUrl });
    const umamiSource = umamiOrigin ? ` ${umamiOrigin}` : '';

    // SPEC-181 follow-up: Sentry has its OWN first-party tunnel under `/api/event`
    // (a separate Cloudflare Worker — infra/cloudflare/sentry-tunnel/). When the
    // tunnel is enabled (`PUBLIC_SENTRY_TUNNEL` set), the browser SDK POSTs
    // envelopes to that same-origin path, so the external `https://*.sentry.io`
    // `connect-src` entry is dropped ('self' covers it). When the tunnel is NOT
    // enabled, `https://*.sentry.io` stays so the SDK can report to Sentry
    // directly. The two proxy paths bind to DIFFERENT Workers (do not merge).
    // NOTE: the `report-uri` directive still points at *.sentry.io directly — CSP
    // violation reports are browser-emitted (not SDK envelopes) and are not
    // tunneled; that directive is independent of `connect-src`.
    const sentryConnectSrc = sentryTunnelEnabled ? '' : ' https://*.sentry.io';

    // HOS-2576 / HOS-91: CSP3 rule. A `style-src` directive that carries a
    // nonce or a hash source causes browsers to IGNORE `'unsafe-inline'` in that
    // SAME directive (nonces/hashes and 'unsafe-inline' are mutually exclusive
    // per spec, precisely so an attacker who can't forge a hash can't fall back
    // to unsafe-inline). So this directive must never gain a hash or a nonce,
    // including the Astro client runtime's fixed `astro-island` style that used
    // to be hash-allowed here: `'unsafe-inline'` already covers it. Dev and prod
    // share the same value.
    const styleSrc = "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'";

    const directives = [
        "default-src 'self'",
        // `'self'` covers every same-origin `<script src>`: the `/_astro/*.js`
        // island bundles Astro emits. It is load-bearing since HOS-369
        // dropped 'strict-dynamic' (see the JSDoc above) — do NOT reintroduce
        // 'strict-dynamic' without also solving external-script trust, or every
        // island bundle stops executing.
        //
        // Cross-origin hosts `'self'` does not cover are allowlisted:
        //   - challenges.cloudflare.com — the Turnstile widget script
        //     (invisible bot-detection on the feedback form, SPEC-301).
        //   - static.cloudflareinsights.com — the Cloudflare Web Analytics
        //     beacon, emitted as an external <script src> by BaseLayout in prod
        //     builds only. It used to ride on 'strict-dynamic' via the nonce the
        //     injector stamped on external tags; with that gone it needs the
        //     explicit host or the beacon is blocked and CWV telemetry dies
        //     silently. (`connect-src` separately allows cloudflareinsights.com,
        //     where the beacon POSTs — the two hosts are different.)
        //   - the Umami origin (HOS-2119), when configured — the tracker script.
        `script-src 'self'${scriptHashSources} https://challenges.cloudflare.com https://static.cloudflareinsights.com${umamiSource}`,
        // `'unsafe-inline'` for every `<style>` element (HOS-2576): Astro's
        // inlined stylesheets, the swapped-in page's blocks on a ClientRouter
        // soft navigation, and the `astro-island{display:contents}` block the
        // client runtime injects at hydration. See `styleSrc` above for why it
        // must never also carry a hash or a nonce.
        styleSrc,
        // Inline `style="..."` attributes: the cards, badges and `data-reveal`
        // stagger set tokenized colors and transition delays this way (see
        // apps/web/src/lib/colors.ts and STYLE_GUIDE.md). It predates HOS-2576
        // and is stated explicitly because `style-src-attr` is the narrower
        // directive and must not depend on what `style-src` allows.
        "style-src-attr 'unsafe-inline'",
        "font-src 'self' https://fonts.gstatic.com",
        `img-src 'self' data: blob: ${remoteImgHosts} ${oauthAvatarHosts} ${videoPosterImgHosts} ${assistantClientLogoHosts} https://cdn.simpleicons.org https://*.tile.openstreetmap.org https://*.openstreetmap.org${validApiUrl ? ` ${new URL(validApiUrl).origin}` : ''}`,
        `connect-src 'self'${validApiUrl ? ` ${validApiUrl}` : ''}${sentryConnectSrc} https://*.tile.openstreetmap.org https://cloudflareinsights.com${umamiSource}`,
        "worker-src 'self' blob:",
        'child-src blob:',
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        // Cloudflare Turnstile renders its challenge in an iframe served from
        // https://challenges.cloudflare.com. 'strict-dynamic' does NOT govern
        // frames, so this host MUST be allowlisted here or the widget can never
        // mount and no token is produced (SPEC-301 feedback form).
        //
        // HOS-1022: three more embed hosts, one per video provider the
        // accommodation editor's "Videos" field promises support for
        // (`VideoGalleryField.tsx`). The accommodation detail page's video
        // section builds its `<iframe src>` from `resolveVideoEmbed()`
        // (`apps/web/src/lib/video-embed.ts`), which ONLY ever emits one of
        // these three fixed templates — never the host-authored URL verbatim —
        // so widening this directive to exactly these three origins is safe:
        //   - https://www.youtube-nocookie.com — YouTube, cookie-less embed.
        //   - https://player.vimeo.com         — Vimeo's dedicated player host.
        //   - https://geo.dailymotion.com       — Dailymotion's player host (www.dailymotion.com/embed 301s here, and a frame redirect is re-checked against this directive).
        // Every other embed origin stays blocked; frame-ancestors 'none' still
        // stops others from embedding us. Do NOT add a provider's bare/`watch`
        // host here (e.g. `youtube.com`) — only the embed-specific host the
        // resolver actually emits.
        //
        // `'self'` in dev ONLY: Astro's ClientRouter runs a dev-only code path,
        // `prepareForClientOnlyComponents()`, which appends a hidden same-origin
        // iframe pointing at the destination URL to collect the Vite-injected
        // styles of `client:only` islands, then `await hydrationDone(iframe)`.
        // A `frame-src` without 'self' blocks that iframe, the await never
        // settles, and the navigation hangs forever between
        // `astro:before-preparation` and `astro:before-swap` — the DOM is never
        // swapped and NavigationProgress' overlay (removed only on
        // `astro:after-swap`) stays pinned over the previous page. It reproduces
        // on every soft-nav to a page holding a `client:only` island, which here
        // means every page with a map (accommodation/destination/event detail,
        // contacto, comparar, */mapa). The production build never emits that
        // iframe, so prod keeps the stricter policy. Same root cause as HOS-91
        // (whose dev-only `style-src` relaxation HOS-2576 made universal):
        // dev-only ClientRouter behaviour meeting an enforcing CSP.
        isDev
            ? "frame-src 'self' https://challenges.cloudflare.com https://www.youtube-nocookie.com https://player.vimeo.com https://geo.dailymotion.com"
            : 'frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com https://player.vimeo.com https://geo.dailymotion.com',
        // The same dev-only iframe needs BOTH sides of the embed relationship:
        // `frame-src` authorises the PARENT to embed, `frame-ancestors` (sent on
        // the iframe's own response, since it loads one of our pages) authorises
        // the CHILD to be embedded. Relaxing only `frame-src` just moves the
        // block to `frame-ancestors 'none'` and the navigation still hangs
        // (verified in the browser — the CSP violation simply changes name).
        // Dev widens it to 'self', so only our own origin may frame us; prod
        // keeps 'none' and stays unembeddable by anyone, ourselves included.
        //
        // HOS-2347: the Umami origin, and only it, may also frame us. The Umami
        // heatmap view renders the real page inside an iframe and draws the
        // clicks over it; without this the browser refuses to render the page
        // ("will not allow ... if another site has embedded it"). The origin is
        // the one derived from `PUBLIC_UMAMI_SCRIPT_URL` (our own first-party
        // subdomain); when unset the directive is unchanged. See
        // `buildFrameAncestors`.
        buildFrameAncestors({ isDev, umamiOrigin }),
        // HOS-2033: the owner's own MP4 plays from the media provider's delivery host
        // (signed URL). Nothing else may serve media.
        "media-src 'self' https://res.cloudinary.com",
        'upgrade-insecure-requests',
        sentryReportUri ? `report-uri ${sentryReportUri}` : null
    ]
        .filter(Boolean)
        .join('; ');

    return directives;
}

// Re-export from shared package for backward compatibility
export { buildSentryReportUri };

/**
 * Resolves the CSP `report-uri` target for the current request.
 *
 * Prefers `PUBLIC_SENTRY_CSP_REPORT_URI` — a dedicated Sentry project
 * (`hospeda-csp`) used ONLY for browser-emitted CSP violation reports, kept
 * separate from the app's own error-tracking project so violation noise never
 * pollutes the app's issue stream. Falls back to the report endpoint derived
 * from the app's own `PUBLIC_SENTRY_DSN` (previous behavior, via
 * {@link buildSentryReportUri}) when the dedicated var is unset, so CSP
 * enforcement is never affected by this var being unset — the previous
 * per-app-DSN behavior keeps working exactly as before.
 *
 * @param params - Object with the app's own Sentry DSN and the optional
 *   dedicated CSP report-uri override, plus `sampled`: whether this response
 *   reports at all. The middleware passes `isCspReportSampled()` so only a
 *   fraction of responses report, since CSP reports share the org-wide Sentry
 *   error quota with real errors. Defaults to `true`.
 * @returns The report-uri target, or `null` when neither is configured or the
 *   response is not sampled.
 */
export function resolveSentryReportUri({
    sentryDsn,
    dedicatedCspReportUri,
    sampled = true
}: {
    readonly sentryDsn: string | undefined;
    readonly dedicatedCspReportUri: string | undefined;
    readonly sampled?: boolean;
}): string | null {
    if (!sampled) {
        return null;
    }
    if (dedicatedCspReportUri) {
        return dedicatedCspReportUri;
    }
    return sentryDsn ? buildSentryReportUri({ dsn: sentryDsn }) : null;
}

// SPEC-182: the admin→web cross-origin signin redirect helper is colocated with
// the callbackUrl validator in `auth-callback.ts` (both manage the same param),
// but is re-exported here so consumers can import it alongside the other
// redirect builders (and so the admin guard's reference point — see T-005 —
// resolves from the documented `middleware-helpers` location).
export { buildAdminLoginRedirect } from './auth-callback';

// ---------------------------------------------------------------------------
// SPEC-113: Profile completion guard helpers
// ---------------------------------------------------------------------------

/**
 * Checks if the current URL path is the profile completion form itself.
 * This is whitelisted in the guard so the form can actually be submitted.
 *
 * Matches: /{locale}/mi-cuenta/completar-perfil/ (and any sub-paths)
 *
 * @param params - Object containing the URL path string
 * @returns True if the path is the completar-perfil route
 */
export function isProfileCompletionRoute({ path }: { path: string }): boolean {
    if (!path) return false;
    const segments = path.replace(/^\//, '').split('/');
    // /{locale}/mi-cuenta/completar-perfil/...
    return (
        segments.length >= 3 &&
        (PROTECTED_SEGMENTS as readonly string[]).includes(segments[1] ?? '') &&
        segments[2] === PROFILE_COMPLETION_SEGMENT
    );
}

/**
 * Checks if the current URL path is the set-password form itself.
 * This is whitelisted in the guard so the form can be submitted or skipped.
 *
 * Matches: /{locale}/mi-cuenta/agregar-contrasena/ (and any sub-paths)
 *
 * @param params - Object containing the URL path string
 * @returns True if the path is the agregar-contrasena route
 */
export function isSetPasswordRoute({ path }: { path: string }): boolean {
    if (!path) return false;
    const segments = path.replace(/^\//, '').split('/');
    // /{locale}/mi-cuenta/agregar-contrasena/...
    return (
        segments.length >= 3 &&
        (PROTECTED_SEGMENTS as readonly string[]).includes(segments[1] ?? '') &&
        segments[2] === SET_PASSWORD_SEGMENT
    );
}

/**
 * Checks whether any of the user's held roles bypasses the profile completion
 * + set-password guard per spec §3.5 (admin and super_admin skip the flow).
 *
 * HOS-296: takes the whole role SET and matches on "holds a bypass role",
 * so a user who is both, say, HOST and ADMIN still gets the bypass.
 *
 * KNOWN PRE-EXISTING BUG (NOT introduced here, deliberately NOT fixed here):
 * `PROFILE_COMPLETION_BYPASS_ROLES` is `['admin', 'super_admin']` — lowercase
 * — while every real role value is UPPERCASE (`RoleEnum.ADMIN === 'ADMIN'`).
 * The comparison has therefore never matched a real actor, so the bypass is
 * already dead in production. Fixing the casing is a behavior change that
 * would let admins skip profile completion for the first time; it needs its
 * own issue rather than riding along with the multi-role cut, so this
 * function preserves the existing (case-sensitive) comparison exactly.
 *
 * @param params - `{ roles }` (RO-RO): every role the user holds.
 * @returns True when at least one held role is exempt from profile completion.
 */
export function isProfileCompletionBypassRole({
    roles
}: {
    readonly roles: readonly string[];
}): boolean {
    return roles.some((role) =>
        (PROFILE_COMPLETION_BYPASS_ROLES as readonly string[]).includes(role)
    );
}

/**
 * Appends a `returnUrl` query param to an onboarding redirect target.
 *
 * The onboarding gates (profile completion, set-password, change-password)
 * interrupt whatever the user was trying to reach. Without carrying that
 * destination forward, finishing the gate drops them on `/mi-cuenta/` and the
 * thing they came to do is lost — which is exactly the gap HOS-838 reports for
 * a brand-new account arriving from a marketing landing.
 *
 * The value is a same-app path taken from the request being interrupted, so it
 * is trustworthy at write time. It is re-validated with `resolveSafeReturnPath`
 * on the way out, because by then the user could have edited the URL by hand.
 *
 * @param params - The base path to redirect to and the destination to carry.
 * @returns `base` unchanged when there is nothing worth carrying, otherwise
 * `base?returnUrl=<encoded>`.
 */
function withReturnUrl({
    base,
    returnUrl
}: {
    readonly base: string;
    readonly returnUrl?: string;
}): string {
    // Nothing to carry, or the destination IS the gate we are redirecting to:
    // a self-referential returnUrl would bounce the user back onto the form
    // they just finished.
    if (!returnUrl || returnUrl.startsWith(base)) {
        return base;
    }
    return `${base}?returnUrl=${encodeURIComponent(returnUrl)}`;
}

/**
 * Builds the redirect URL for the profile completion form.
 *
 * @param params - Object with locale and, optionally, the destination the user
 * was interrupted on — carried through as `returnUrl` (HOS-838).
 * @returns Absolute path to `/{locale}/mi-cuenta/completar-perfil/`, with a
 * `returnUrl` query param when a destination was supplied.
 */
export function buildProfileCompletionRedirect({
    locale,
    returnUrl
}: {
    readonly locale: SupportedLocale;
    readonly returnUrl?: string;
}): string {
    return withReturnUrl({
        base: `/${locale}/mi-cuenta/${PROFILE_COMPLETION_SEGMENT}/`,
        returnUrl
    });
}

/**
 * Builds the redirect URL for the set-password form.
 *
 * @param params - Object with locale and, optionally, the destination the user
 * was interrupted on — carried through as `returnUrl` (HOS-838).
 * @returns Absolute path to `/{locale}/mi-cuenta/agregar-contrasena/`, with a
 * `returnUrl` query param when a destination was supplied.
 */
export function buildSetPasswordRedirect({
    locale,
    returnUrl
}: {
    readonly locale: SupportedLocale;
    readonly returnUrl?: string;
}): string {
    return withReturnUrl({
        base: `/${locale}/mi-cuenta/${SET_PASSWORD_SEGMENT}/`,
        returnUrl
    });
}

/**
 * Checks whether the currently authenticated user holds an admin or super_admin
 * role that grants them a bypass of the profile completion guard (spec §3.5).
 *
 * Calls GET /api/v1/public/auth/me to obtain the actor's role SET. Only called
 * when a redirect would otherwise be issued, so the extra HTTP call is rare.
 *
 * HOS-296: reads `data.actor.roles` (array). The previous implementation
 * hand-cast the payload to a LOCAL `{ actor?: { role?: string } }` type — a
 * cast the compiler cannot check against the real response, so dropping the
 * `role` scalar would have left it silently `undefined` here with no build
 * error (spec §7.2, sweep-inventory site #5).
 *
 * Returns false on any error so we default to requiring profile completion
 * (safer: an admin getting the completion form once is a better outcome than
 * a regular user never being redirected).
 *
 * @param params - Object with the raw Cookie request header value (or null)
 * @returns True if one of the user's roles grants a bypass of the completion flow
 */
export async function isAdminBypassUser({
    cookieHeader
}: {
    cookieHeader: string | null;
}): Promise<boolean> {
    if (!cookieHeader) {
        return false;
    }

    const apiUrl = getMiddlewareApiUrl();

    try {
        const response = await fetch(`${apiUrl}/api/v1/public/auth/me`, {
            headers: {
                cookie: cookieHeader
            }
        });

        if (!response.ok) {
            return false;
        }

        const data = (await response.json()) as {
            data?: { actor?: { roles?: readonly string[] }; isAuthenticated?: boolean };
        };

        // `/auth/me` is `skipAuth`: an invalid session answers 200 with a
        // guest actor, so `response.ok` proves nothing about authentication.
        if (data?.data?.isAuthenticated !== true) {
            return false;
        }

        const rawRoles = data.data.actor?.roles;
        const roles = Array.isArray(rawRoles)
            ? rawRoles.filter((role): role is string => typeof role === 'string')
            : [];
        return isProfileCompletionBypassRole({ roles });
    } catch {
        webLogger.warn('[middleware] Failed to fetch actor roles from /auth/me for bypass check');
        return false;
    }
}

/**
 * Fetches profile completion status from the API for a given user session.
 *
 * Calls GET /api/v1/protected/profile/status — an endpoint that requires an
 * authenticated session (cookie forwarded) and returns the four completion
 * flags used by the middleware guard (SPEC-113 T-113-06).
 *
 * Returns null on any network error so the middleware can fail-open
 * (allow through) rather than blocking every user on an API outage.
 *
 * @param params - Object with the raw Cookie request header value (or null)
 * @returns Profile status flags, or null if the request fails
 */
export async function parseProfileStatus({
    cookieHeader
}: {
    cookieHeader: string | null;
}): Promise<ProfileStatus | null> {
    if (!cookieHeader) {
        return null;
    }

    const apiUrl = getMiddlewareApiUrl();

    try {
        const response = await fetch(`${apiUrl}/api/v1/protected/profile/status`, {
            headers: {
                cookie: cookieHeader
            }
        });

        if (!response.ok) {
            return null;
        }

        const data = (await response.json()) as {
            data?: {
                profileCompleted?: boolean;
                setPasswordPrompted?: boolean;
                hasOAuthAccount?: boolean;
                hasCredentialAccount?: boolean;
                canChooseNewsletter?: boolean;
                termsAccepted?: boolean;
            };
        };

        if (!data?.data) {
            return null;
        }

        return {
            profileCompleted: data.data.profileCompleted ?? false,
            setPasswordPrompted: data.data.setPasswordPrompted ?? false,
            hasOAuthAccount: data.data.hasOAuthAccount ?? false,
            hasCredentialAccount: data.data.hasCredentialAccount ?? false,
            canChooseNewsletter: data.data.canChooseNewsletter === true,
            termsAccepted: data.data.termsAccepted === true
        };
    } catch {
        webLogger.warn('[middleware] Failed to fetch profile status from API');
        return null;
    }
}

/**
 * Re-exported from its dependency-free home so the global middleware keeps its
 * import. Lightweight endpoints (`robots.txt`, `llms.txt`, `/api/indexnow`)
 * import `@/lib/noindex-hosts` directly — see that file for why.
 */
export { parseNoindexHosts } from './noindex-hosts';

// ---------------------------------------------------------------------------
// SPEC-239: Must-change-password guard helpers
// ---------------------------------------------------------------------------

/**
 * Checks if the current URL path is the change-password form itself.
 * This route is whitelisted in the guard so the form can actually be submitted.
 *
 * Matches: /{locale}/mi-cuenta/cambiar-contrasena/ (and any sub-paths)
 *
 * @param params - Object containing the URL path string
 * @returns True if the path is the cambiar-contrasena route
 */
export function isChangePasswordRoute({ path }: { path: string }): boolean {
    if (!path) return false;
    const segments = path.replace(/^\//, '').split('/');
    // /{locale}/mi-cuenta/cambiar-contrasena/...
    return (
        segments.length >= 3 &&
        (PROTECTED_SEGMENTS as readonly string[]).includes(segments[1] ?? '') &&
        segments[2] === CHANGE_PASSWORD_SEGMENT
    );
}

/**
 * Builds the redirect URL for the change-password form.
 *
 * @param params - Object with locale and, optionally, the destination the user
 * was interrupted on — carried through as `returnUrl` (HOS-838).
 * @returns Absolute path to `/{locale}/mi-cuenta/cambiar-contrasena/`, with a
 * `returnUrl` query param when a destination was supplied.
 */
export function buildChangePasswordRedirect({
    locale,
    returnUrl
}: {
    readonly locale: SupportedLocale;
    readonly returnUrl?: string;
}): string {
    return withReturnUrl({
        base: `/${locale}/mi-cuenta/${CHANGE_PASSWORD_SEGMENT}/`,
        returnUrl
    });
}
