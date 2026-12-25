/**
 * Astro middleware for locale validation and authentication protection.
 *
 * Pipeline (in order):
 * 1. Skip static assets and API routes
 * 2. Handle Server Island requests (skip locale enforcement; no session
 *    parse — see the Step 2 block below for why)
 * 3. Enforce trailing slash (301/308 redirect before Astro resolves the
 *    route) — ALSO resolves against every legacy alias below (with the
 *    slash appended) before falling back to a plain slash-only redirect, so
 *    a legacy link missing its trailing slash still resolves in one hop
 *    (H-110; see `@/lib/legacy-redirects`)
 * 3.1. Legacy URL aliases (`/mi-cuenta/messages` -> `/mi-cuenta/consultas`,
 *      `/blog` -> `/publicaciones`, `/publicaciones/autor` -> `/autores`,
 *      and the three H-110 facet-landing legacy-English-slug redirects —
 *      `/alojamientos/tipo/cabin` -> `/alojamientos/tipo/cabana`,
 *      legacy English event category slugs redirect to their Spanish equivalents,
 *      and the same applies to post category slugs.
 *      redirect before locale/route resolution. Chained aliases (e.g. the
 *      `/blog` + post-category case) resolve in a SINGLE hop — see
 *      `resolveLegacyRedirectTarget` in `@/lib/legacy-redirects` for the
 *      full alias list and the one-hop composition rules.
 * 4. Extract and validate locale from URL path; redirect invalid locales to default
 * 5. Set validated locale in context.locals
 * 6. Parse session only for routes that need it (protected + auth)
 * 7. Protect /mi-cuenta/* routes (redirect to login if unauthenticated)
 * 8. Rewrite 404 responses to the custom 404 page (Markdown 404 for agents, HOS-3146)
 * 8b. Rewrite 410 (Gone) responses to the same styled page, forcing the 410 status
 * 9. Set Content-Security-Policy header (enforce mode, HOS-30 Phase 2) on HTML responses
 * 10. Set X-Robots-Tag noindex on hosts in HOSPEDA_NOINDEX_HOSTS (e.g. staging)
 * 11. Serialize the collected cache tags into the Cache-Tag header on
 *     edge-cacheable responses (HOS-369 W1-1)
 *
 * Steps 1-11 above run inside `runMiddlewarePipeline`, which has many early
 * `return`s (static assets, redirects, 404/410 rewrites). `onRequest` itself
 * is a thin wrapper around it that applies the baseline security headers
 * (HSTS, X-Content-Type-Options, Referrer-Policy — H-170) to WHATEVER
 * Response comes back, so every exit path gets them without having to
 * duplicate the call at each early return.
 */

import { defineMiddleware } from 'astro:middleware';
import { CACHE_TAG_HEADER_NAME, serializeCacheTags } from '@repo/cache-tags';
import { isCspReportSampled } from '@repo/utils';
import type { APIContext, MiddlewareNext } from 'astro';
import { collectCspHashes } from '../integrations/csp-hash-collector';
import { answerReceiptCapabilityRequest } from './lib/account/receipt-capability';
import { destinationsApi } from './lib/api/endpoints';
import { extractVisitorIp, runWithVisitorIp } from './lib/api/visitor-ip-context';
import { LISTING_PRIVATE_CONTROL } from './lib/cache/listing-cache';
import { schedulePurgeOnDeploy } from './lib/cache/purge-on-deploy';
import { isEdgeCacheableControl, isResponseDegraded } from './lib/cache/response-cache';
import {
    getInternalApiUrl,
    getInternalRequestSecret,
    getNoindexHosts,
    isDevelopment,
    isProduction
} from './lib/env';
import { DEFAULT_LOCALE, isValidLocale } from './lib/i18n';
import { initIconSprite } from './lib/icon-sprite';
import { reportInternalBypassSelfCheck } from './lib/internal-bypass-report';
import { resolveLegacyRedirectTarget } from './lib/legacy-redirects';
import {
    applyListingPreviewHeaders,
    isListingPreviewPath
} from './lib/listing-preview/listing-preview-headers';
import { isAccountLocaleExempt, localizePath } from './lib/locale-exemptions';
import { answerMarkdownNotFound } from './lib/markdown-export/markdown-not-found';
import {
    isMarkdownTwinPath,
    negotiateDestinationHierarchyRedirect,
    negotiateMarkdownRedirect,
    negotiatesOnAccept
} from './lib/markdown-export/markdown-routes';
import {
    buildChangePasswordRedirect,
    buildCspHeader,
    buildLanguageRedirect,
    buildLocaleRedirect,
    buildLoginRedirect,
    buildProfileCompletionRedirect,
    buildRedirectResponse,
    buildSetPasswordRedirect,
    extractLocaleFromPath,
    IMAGE_ENDPOINT_CACHE_CONTROL,
    isAdminBypassUser,
    isAuthRoute,
    isChangePasswordRoute,
    isImageEndpointRoute,
    isLanguageNeutralRoute,
    isProfileCompletionRequiredSessionOptionalRoute,
    isProfileCompletionRoute,
    isProtectedRoute,
    isServerIslandRoute,
    isSessionOptionalRoute,
    isSetPasswordRoute,
    isStaticAssetRoute,
    parseNoindexHosts,
    parseProfileStatus,
    parseReceiptCapabilityRequest,
    parseSessionUser,
    resolveSentryReportUri
} from './lib/middleware-helpers';
import { applySecurityHeaders } from './lib/security-headers';
import { resolveRequestLocale } from './lib/visitor-locale';
import { CJS_ESM_BRIDGES_WARMED } from './lib/warm-cjs-esm-bridges';

/**
 * Boot-time link of CommonJS -> ESM-only dependency bridges (HOS-370).
 *
 * Middleware is part of the SSR **entry** chunk, so importing the warm-up module
 * here is what forces those bridges to be linked during boot — single-threaded,
 * before the listener accepts traffic — instead of mid-request from a lazily
 * loaded route chunk, where the synchronous `require(esm)` link can lose a race
 * and permanently 500 that route. The assertion exists so the module cannot be
 * tree-shaken out of the entry: a side-effect-only import with no referenced
 * binding is droppable, a referenced one is not.
 */
if (!CJS_ESM_BRIDGES_WARMED) {
    throw new Error('[middleware] CJS/ESM bridge warm-up module failed to load');
}

/**
 * Boot-time activation of the external icon sprite (HOS-369 W3-6).
 *
 * Middleware is part of the SSR **entry** chunk, so this runs once during boot,
 * before the listener accepts traffic — which is the only correct time. Sprite
 * mode is a module-level singleton in `@repo/icons`; flipping it from a layout
 * or a page would leave every icon already rendered in that tree inline, and the
 * document would ship both forms. Building the sprite itself (rendering ~1,000
 * symbols and hashing them) also belongs to boot, not to a request.
 *
 * It stays OFF until this call, which is what leaves `apps/admin` — which has no
 * sprite endpoint and never makes it — rendering icons exactly as before.
 *
 * Guarded by `import.meta.env.SSR` for the same reason the self-check below is:
 * it is false under vitest, and a module-level singleton flipped there would
 * reach into every OTHER test in the same worker that renders an icon, changing
 * markup those tests never asked about. Production and `astro build` both see
 * `true`, so the shipped behaviour is unconditional.
 */
if (import.meta.env.SSR) {
    initIconSprite();
}

/**
 * Hosts whose responses must include `X-Robots-Tag: noindex, nofollow`.
 * The same list also drives the restrictive `robots.txt` body served
 * by `pages/robots.txt.ts`; `parseNoindexHosts` is the single source of
 * truth so the two mechanisms can never drift.
 */
const NOINDEX_HOSTS = parseNoindexHosts(getNoindexHosts());

/**
 * CSP header name for all HTML responses.
 * HOS-30 T-020: Phase 2 enforce — flipped from `Content-Security-Policy-Report-Only`.
 */
const CSP_HEADER_NAME = 'Content-Security-Policy';

/** `Cache-Control` for every 404 this app emits (HOS-2578). */
const NO_STORE_CONTROL = 'no-store';

/**
 * Startup self-check for the SSR internal-request rate-limit bypass
 * (HOS-155, incident follow-up to HOS-103).
 *
 * Runs exactly once, at module load, only when actually running on the SSR
 * server (`import.meta.env.SSR`) — never during the build/prerender pass and
 * never in the browser bundle. On misconfiguration this ALERTS LOUDLY (ERROR
 * log + Sentry capture) but deliberately never throws: a bug in the alert
 * path itself must not turn into a boot crash-loop. See
 * `./lib/internal-bypass-selfcheck.ts` for the pure check logic and
 * `./lib/internal-bypass-report.ts` for the (unit-tested) alerting wrapper,
 * plus full incident background.
 *
 * This block's build-time safety (it never runs during `astro build`) relies
 * on the HOS-74 invariant that NO route declares `export const prerender =
 * true` — enforced by the guard test in `./lib/__tests__/csp-middleware.test.ts`.
 */
if (import.meta.env.SSR) {
    try {
        reportInternalBypassSelfCheck({
            internalApiUrl: getInternalApiUrl(),
            internalRequestSecret: getInternalRequestSecret(),
            isProd: isProduction()
        });
    } catch (error) {
        // The self-check must never break middleware module load.
        console.error('[web] SSR internal-bypass self-check threw unexpectedly:', error);
    }
}

/**
 * Main middleware handler for all requests in the web application.
 *
 * Delegates to `runMiddlewarePipeline` for the actual Steps 1-11 logic, then
 * applies the baseline security headers (H-170) to whatever `Response` comes
 * back — see the module doc above for why this wrapper exists instead of
 * setting the headers inline at each early return.
 */
export const onRequest = defineMiddleware(async (context, next) => {
    const passDepth = context.locals.middlewarePassDepth ?? 0;
    context.locals.middlewarePassDepth = passDepth + 1;
    const isNestedPass = passDepth > 0;

    // HOS-1973: bind the visitor IP so SSR calls to the API forward it.
    const response = await runWithVisitorIp({
        headers: context.request.headers,
        fn: () => runMiddlewarePipeline(context, next, isNestedPass)
    });
    applySecurityHeaders({ headers: response.headers, pathname: context.url.pathname });
    return response;
});

/**
 * Steps 1-11 of the request pipeline (see the module doc above). Extracted
 * from `onRequest` so the security-headers wrapper above can apply to every
 * one of this function's many early-return exit paths in a single place.
 *
 * @param context - The Astro `APIContext` for the current request.
 * @param next - Astro's `MiddlewareNext`, invoking the rest of the pipeline.
 * @returns The `Response` for this request.
 */
async function runMiddlewarePipeline(
    context: APIContext,
    next: MiddlewareNext,
    isNestedPass: boolean
): Promise<Response> {
    // Step -1: Take this process's one shot at purging the edge cache for the
    // deploy that started it (HOS-427). Deliberately the FIRST thing in the
    // handler, before the static-asset early return, so that whatever request
    // reaches this container first starts the clock.
    //
    // Coolify's healthcheck is enabled on both environments, so the first
    // request is normally the `/api/health/` probe and the timing is
    // deterministic. The module purges twice from here (120 s and 300 s, HOS-2577)
    // so the old container's drain window is covered; see its header.
    //
    // No-ops on every subsequent call, never awaits, and never throws.
    void schedulePurgeOnDeploy();

    const path = context.url.pathname;

    // Step 0: Open the cache-tag collector for this request. Created before any
    // branch returns so `Astro.locals.cacheTags` is never undefined for a
    // downstream caller, whatever path the request takes. Serialized into the
    // `Cache-Tag` header at Step 11 (HOS-369 W1-1).
    context.locals.cacheTags = new Set<string>();

    // Step 0b: Open the degraded-render veto for this request (HOS-1154).
    // Same lifecycle and same rationale as the collector above — created
    // before any branch returns so no consumer ever reads `undefined`, raised
    // during the render by whatever component draws a failure state, and
    // applied at Step 11 once the render is over. It starts `false` because
    // "nothing said this render failed" is the only honest starting point;
    // only a render can raise it.
    context.locals.responseDegraded = false;

    // Step 1: Skip static assets and API routes — no middleware processing needed.
    if (isStaticAssetRoute({ path })) {
        // Sentry HOSPEDA-WEB-20 / WEB-25: this bypass never sets `locals.locale`,
        // yet Astro still routes `/_profiler/`, `/api/`, `/_foo/...` (bot scans)
        // to the `[lang]` pages with `lang="_profiler"`. Those pages read
        // `locals.locale` unguarded and crash with a 500. A bypassed path whose
        // matched `[lang]` param is not a supported locale is simply not a page:
        // answer 404 here, once, instead of guarding every `[lang]` page.
        // Real assets and endpoints match no `[lang]` param (or a real locale).
        const matchedLang = context.params?.lang;
        if (typeof matchedLang === 'string' && !isValidLocale(matchedLang)) {
            return new Response(null, {
                status: 404,
                headers: { 'Cache-Control': NO_STORE_CONTROL }
            });
        }

        // The on-demand image endpoint (`/_image`) is a dynamic route, so the
        // @astrojs/node adapter's automatic long-cache header (physical
        // dist/client/_astro/* files only) never reaches it — every request
        // would re-run a Sharp transform and be re-fetched. Give it an explicit
        // immutable cache so the LCP hero is cached by the browser/CDN
        // (HOS-160 lever C). All other static routes pass through untouched.
        if (isImageEndpointRoute({ path })) {
            const response = await next();
            if (response.status === 404) {
                // HOS-2578: a bad `href` may be a file generated later.
                response.headers.set('Cache-Control', NO_STORE_CONTROL);
                return response;
            }
            // Only cache SUCCESSFUL transforms as immutable. A transient Sharp
            // failure (500) or a bad `href` (404) must NOT be pinned for a year
            // by the browser/CDN, which would keep serving a broken hero long
            // after the cause is fixed, with no natural revalidation.
            if (response.ok) {
                response.headers.set('Cache-Control', IMAGE_ENDPOINT_CACHE_CONTROL);
            }
            return response;
        }
        // HOS-2578: a 404 on this branch is never cacheable. It covers the
        // content-addressed assets (`/_astro/<hash>.*`, `/icons/<hash>.svg`,
        // `/i18n/<hash>.js`) and the `/_image` endpoint. During a rollout the OLD
        // container answers the NEW hash with a 404 carrying no Cache-Control;
        // Cloudflare stores it and hands the browser its zone default
        // (`max-age=14400`), so a shared chunk (`react.<hash>.js`) leaves every
        // island un-hydrated for 4h. A 404 is a statement about "right now": an
        // asset generated after the rollout must not stay missing in a cache.
        // Same mechanism as HOS-2080. Only the 404 is touched; a 200 keeps the
        // adapter's own header.
        const response = await next();
        if (response.status === 404) {
            response.headers.set('Cache-Control', NO_STORE_CONTROL);
        }
        return response;
    }

    // Step 2: Server Island requests skip locale validation (Astro routes them
    // via /_server-islands/* with their own internal resolution; injecting a
    // locale redirect here would break them).
    //
    // This block used to ALSO call `parseSessionUser()` unconditionally for
    // every Server Island request. `server:defer` islands are each a SEPARATE
    // browser→server HTTP request, so an island mounted on every page (the
    // mobile menu) fired an extra `get-session` call on EVERY page view
    // site-wide, flooding the API's `auth` rate-limit bucket (50/5min per IP).
    // Removed: the two islands that used to rely on this (`MobileMenuIsland`,
    // `NextEventsSection`) now resolve auth state themselves — the mobile menu
    // reads the shared client-side `authMeSnapshot` cache (see
    // `MobileMenuIsland.astro`'s file doc), and `NextEventsSection` uses an
    // optimistic client-hydration fallback (see its own comments) — neither
    // depends on `Astro.locals.user` being populated here anymore.
    if (isServerIslandRoute({ path })) {
        (context.locals as { user: null }).user = null;
        return next();
    }

    // Step 2b (HOS-2765): the emailed «Ver recibo» link carries its own credential, so
    // it is answered HERE, before the trailing-slash and locale redirects (which would
    // copy the token into a `Location` header), before the session and before every
    // account gate. Supported spellings (no slash, no locale) are normalized internally,
    // not redirected. A rejected token, or an unsupported language, is a private 404
    // whatever session the visitor has.
    const receiptCapability = parseReceiptCapabilityRequest({ path, search: context.url.search });
    if (receiptCapability) {
        const capabilityLocale = receiptCapability.locale ?? DEFAULT_LOCALE;
        (context.locals as { user: null }).user = null;
        (context.locals as { locale: typeof capabilityLocale }).locale = capabilityLocale;
        return answerReceiptCapabilityRequest({
            receiptId: receiptCapability.receiptId,
            token: context.url.searchParams.get('t') ?? '',
            locale: capabilityLocale,
            unsupportedLocale: receiptCapability.unsupportedLocale,
            ip: extractVisitorIp({ headers: context.request.headers })
        });
    }

    // Step 3: Enforce trailing slash before Astro tries to resolve the route.
    // With trailingSlash: 'always' in astro.config.mjs, a path without a trailing
    // slash would cause Astro to throw instead of returning a clean 404.
    //
    // H-110: resolved against `resolveLegacyRedirectTarget` FIRST, with the
    // slash appended. Without this, a legacy link missing its trailing slash
    // (e.g. a legacy English category slug without a trailing slash would get its OWN 301
    // right here (just adding the slash) — one hop before Step 3.1 ever gets
    // a chance to resolve the alias, forcing a SECOND request to discover
    // it. Checking here first means the fully-resolved destination is used
    // directly, so even a slash-missing legacy link takes exactly one hop.
    //
    // HOS-962: the Markdown twins (`/es/alojamientos/casa.md`) are the one
    // exemption. An extension route never resolves with a slash, and this is
    // the ONLY step they skip: an exact matcher, never "any path ending in
    // `.md`", so every other guard below still runs on them.
    if (path !== '/' && !path.endsWith('/')) {
        if (!isMarkdownTwinPath({ path })) {
            const search = context.url.search;
            const pathWithSlash = `${path}/`;
            const legacyRedirect = resolveLegacyRedirectTarget({ path: pathWithSlash });
            // HOS-2359 (OD-6): every redirect below that copies `search` goes
            // through `buildRedirectResponse`, which marks it no-store when the
            // query is non-empty — a cached redirect would replay one visitor's
            // UTMs to the next.
            if (legacyRedirect) {
                return buildRedirectResponse({
                    context,
                    location: `${legacyRedirect.target}${search}`,
                    status: legacyRedirect.status
                });
            }
            return buildRedirectResponse({
                context,
                location: `${pathWithSlash}${search}`,
                status: 301
            });
        }
    }

    // Step 3.1: Legacy URL aliases (the position ordinary, already-slashed
    // legacy links resolve at — see the module doc above and
    // `resolveLegacyRedirectTarget` in `@/lib/legacy-redirects` for the full
    // alias list, status codes, and the `/blog` + post-category one-hop
    // composition rule).
    const legacyRedirect = resolveLegacyRedirectTarget({ path });
    if (legacyRedirect) {
        const search = context.url.search;
        return buildRedirectResponse({
            context,
            location: `${legacyRedirect.target}${search}`,
            status: legacyRedirect.status
        });
    }

    // Step 4: Extract and validate locale from the URL path.
    const { locale: pathLocale, restOfPath } = extractLocaleFromPath({ path });

    // If the locale segment is missing or not a supported locale, redirect to the
    // default locale while preserving the rest of the path AND the query string.
    // REQ-19: 301 (permanent) — this is a stable URL strategy decision; Google
    // passes full link equity through 301s but not through the default 302.
    //
    // `context.url.search` is passed for the same reason Steps 3, 3.1 and 3.2
    // pass it: dropping it silently strips campaign parameters from every
    // locale-less link (`/?utm_source=newsletter` → a bare `/es/`), and the
    // attribution is gone before analytics sees the first pageview.
    //
    // A language-neutral route is the one exception (HOS-981). `/qr/{slug}/` is
    // printed on a physical sign, so its URL is fixed in ink and cannot acquire
    // a locale after the fact.
    //
    // Without the exception this does NOT cost a hop — it costs the route. `qr`
    // is two letters, so it matches `LOCALE_SHAPED_SEGMENT` and takes the
    // "unsupported language" branch of `extractLocaleFromPath`, which REPLACES
    // the segment instead of keeping it: `restOfPath` comes back as
    // `/{slug}/` and the redirect lands on `/es/{slug}/`, a 404. The `qr` is
    // eaten. Do not read this guard as a latency optimisation.
    //
    // Only the redirect is suppressed — the request continues down the same
    // pipeline as any other, so the trailing-slash rule, the 404 rewrite and
    // the security headers all still apply to it.
    // The root is the one URL that answers in the visitor's own language
    // (HOS-3226): cookie, then `Accept-Language`, then `es`. It depends on the
    // visitor, so it is a non-storable 302 instead of the 301 below.
    if (path === '/') {
        const visitorLocale = resolveRequestLocale({
            cookieHeader: context.request.headers.get('cookie'),
            acceptLanguage: context.request.headers.get('accept-language')
        });
        return buildLanguageRedirect({
            context,
            location: `/${visitorLocale}/${context.url.search}`,
            variesByVisitor: true
        });
    }

    if (pathLocale === null && !isLanguageNeutralRoute({ path })) {
        const redirectUrl = buildLocaleRedirect({
            restOfPath: restOfPath || path,
            search: context.url.search
        });
        return buildRedirectResponse({ context, location: redirectUrl, status: 301 });
    }

    // A language-neutral route carries no locale segment to read, but every step
    // below still needs one — for `locals.locale`, and for the URLs the auth
    // guards build. The default is the honest answer for a URL that deliberately
    // declares no language.
    const locale = pathLocale ?? DEFAULT_LOCALE;

    // Step 5: Store the validated locale in locals for downstream pages/components.
    (context.locals as { locale: typeof locale }).locale = locale;

    // Step 5b (HOS-962): an agent that asks a public detail URL for Markdown
    // (`Accept: text/markdown` preferred over `text/html`) is sent to the
    // `.md` twin (HOS-3146: a locale home to `/es/index.md`) with a non-storable
    // 303, never the body on the HTML URL: the edge does not vary by `Accept`, so a Markdown
    // body there could be replayed to a browser. See
    // `lib/markdown-export/markdown-routes.ts` for the whole decision.
    // A hierarchical destination URL (`/es/destinos/entre-rios/colon/`) does
    // not carry the twin's slug, so it is resolved with the page's own lookup;
    // that read happens only for a request that asked for Markdown.
    const acceptHeader = context.request.headers.get('accept');
    const markdownRedirect =
        negotiateMarkdownRedirect({ method: context.request.method, path, accept: acceptHeader }) ??
        (await negotiateDestinationHierarchyRedirect({
            method: context.request.method,
            path,
            accept: acceptHeader,
            resolvePath: ({ path: destinationPath }) =>
                destinationsApi.getByPath({ path: destinationPath })
        }));
    if (markdownRedirect) return markdownRedirect;

    // Step 6: Parse the session only for routes that actually need it.
    // Calling the auth API on every request would be wasteful; public pages
    // don't need the user object at all.
    //
    // `context.isPrerendered` (Astro 5+) is true when the route being rendered
    // is statically prerendered. On prerendered pages there is no real request,
    // so accessing `request.headers` triggers an Astro 6 warning and there is
    // no session to parse anyway. Skip session work for those pages and treat
    // the visitor as anonymous — client islands will hydrate and fetch their
    // own session via `/api/v1/public/auth/me` when needed.
    const needsSession =
        !context.isPrerendered &&
        (isProtectedRoute({ path }) || isAuthRoute({ path }) || isSessionOptionalRoute({ path }));

    if (needsSession) {
        // HOS-296: `parseSessionUser` reads `/api/v1/public/auth/me` — the only
        // endpoint carrying the role SET — in exactly ONE request. The step-7.2
        // `mustChangePassword` gate below is served from the same payload
        // (`actor.mustChangePassword`), so no route pays a second round-trip.
        const user = await parseSessionUser({
            cookieHeader: context.request.headers.get('cookie')
        });
        (context.locals as { user: typeof user }).user = user;

        // Step 6b (HOS-3226): a signed-in account always sees its saved
        // language. Only page loads are moved; a form POST keeps its URL.
        const accountLocale = user?.languageWeb;
        if (
            accountLocale &&
            accountLocale !== locale &&
            context.request.method === 'GET' &&
            !isAccountLocaleExempt({ path })
        ) {
            return buildLanguageRedirect({
                context,
                location: `${localizePath({ path, locale: accountLocale })}${context.url.search}`
            });
        }

        // Step 7: Redirect unauthenticated users away from protected routes.
        if (isProtectedRoute({ path }) && !user) {
            // HOS-2555: keep the query string (pagination, filters, search) so the
            // post-login landing is exactly the URL the visitor asked for.
            const loginUrl = buildLoginRedirect({
                locale,
                currentUrl: `${path}${context.url.search}`
            });
            return context.redirect(loginUrl);
        }

        // The path the user was actually trying to reach, carried through every
        // onboarding gate below so finishing them lands there instead of on
        // `/mi-cuenta/` (HOS-838). Includes the query string: a destination
        // like a legacy vertical segment in an account URL is only useful
        // with its params intact. `buildLoginRedirect` above carries it too (HOS-2555).
        const interruptedDestination = `${path}${context.url.search}`;

        // Step 7.2 (SPEC-239): Must-change-password gate.
        //
        // Venue/experience owners are provisioned with a server-generated password and
        // the `mustChangePassword` flag set to true. Until they choose a personal
        // password, ALL protected routes (except the change-password page itself
        // and auth/signout) redirect to /mi-cuenta/cambiar-contrasena/.
        //
        // Whitelist:
        //   - The cambiar-contrasena page itself (prevents redirect loop).
        //   - Auth routes (signout must always work).
        // Fail-open: if mustChangePassword is missing/false, pass through.
        // HOS-354: an operator inside the account cannot answer this gate or the
        // next one for the customer, so neither applies to them.
        if (
            user &&
            !user.actingAs &&
            user.mustChangePassword === true &&
            isProtectedRoute({ path }) &&
            !isChangePasswordRoute({ path }) &&
            !isAuthRoute({ path })
        ) {
            const redirectUrl = buildChangePasswordRedirect({
                locale,
                returnUrl: interruptedDestination
            });
            return context.redirect(redirectUrl);
        }

        // Step 7.5 (SPEC-113): Profile completion + set-password guard.
        //
        // Runs on protected routes with a valid user, plus on the subset of
        // session-optional routes listed in
        // `PROFILE_COMPLETION_REQUIRED_SESSION_OPTIONAL_SEGMENTS` (e.g.
        // `/publicar/*`). Guests on those routes still pass through normally
        // — only signed-in users with incomplete profiles get bounced.
        //
        // Admin and super_admin roles skip the flow entirely (spec §3.5).  The
        // two completion routes themselves are whitelisted so form submissions
        // are never caught in a redirect loop.
        const guardApplies =
            user &&
            !user.actingAs &&
            (isProtectedRoute({ path }) ||
                isProfileCompletionRequiredSessionOptionalRoute({ path }));

        if (guardApplies) {
            // Reuse the status response for both redirects and initial form data.
            const cookieHeader = context.request.headers.get('cookie');
            const profileStatus = await parseProfileStatus({ cookieHeader });
            context.locals.canChooseProfileNewsletter = profileStatus?.canChooseNewsletter === true;
            context.locals.termsAccepted = profileStatus?.termsAccepted === true;

            // profileStatus may be null on API errors — fail-open (allow through).
            if (profileStatus) {
                // Role bypass approach: the admin/super_admin bypass roles are
                // resolved lazily from /api/v1/public/auth/me, only when a
                // redirect would otherwise occur. This avoids an extra HTTP
                // call on every request where the flags already pass.
                // (`user.roles` is available here since HOS-296, but keeping
                // the lazy fetch preserves the existing call pattern and its
                // fail-closed error handling.)

                const needsProfileCompletion =
                    !profileStatus.profileCompleted &&
                    !isProfileCompletionRoute({ path }) &&
                    !isSetPasswordRoute({ path });

                if (needsProfileCompletion) {
                    // Check admin bypass before redirecting.
                    const isBypass = await isAdminBypassUser({ cookieHeader });
                    if (!isBypass) {
                        const redirectUrl = buildProfileCompletionRedirect({
                            locale,
                            returnUrl: interruptedDestination
                        });
                        return context.redirect(redirectUrl);
                    }
                } else {
                    const needsSetPassword =
                        profileStatus.profileCompleted &&
                        profileStatus.hasOAuthAccount &&
                        !profileStatus.hasCredentialAccount &&
                        !profileStatus.setPasswordPrompted &&
                        !isSetPasswordRoute({ path }) &&
                        !isProfileCompletionRoute({ path });

                    if (needsSetPassword) {
                        const isBypass = await isAdminBypassUser({ cookieHeader });
                        if (!isBypass) {
                            const redirectUrl = buildSetPasswordRedirect({
                                locale,
                                returnUrl: interruptedDestination
                            });
                            return context.redirect(redirectUrl);
                        }
                    }
                }
            }
        }
    } else {
        // Ensure locals.user is always defined so pages don't need to check for undefined.
        (context.locals as { user: null }).user = null;
    }

    let response = await next();

    // Step 8: If the downstream handler returned a 404, rewrite to our custom 404 page
    // so it renders with the full site layout and i18n context. Astro shares
    // `locals` across rewrite rendering phases and re-runs middleware for each
    // phase. HOS-2015: rewriting a nested pagination 404 starts another phase
    // from inside a rewrite, eventually producing Astro's 508 Loop Detected.
    // Leave nested 404s raw so the outermost pass renders the custom page once.
    //
    // HOS-1868: the `response.body === null` guard is not cosmetic — it is what
    // stops a 508, and it mirrors the condition Astro itself uses to reroute an
    // empty error response (`REROUTABLE_STATUS_CODES` + `body === null` in
    // `astro/dist/core/routing/handler.js`). Without it, a pagination shim's
    // `Astro.rewrite` that lands on a page returning `Response(null, {404})`
    // produces TWO error rewrites for one request:
    //   1. the inner rewrite pass rewrites the body-less 404 to `/404` and
    //      returns that rendered page (status 404, non-null body);
    //   2. the outer pass receives it, sees status 404 again and rewrites a
    //      SECOND time — the third rewrite of the request.
    // Astro's loop counter (`handleMiddleware` increments it per pass) then
    // reaches 4 and the request dies with `508 Loop Detected`. Skipping already
    // rendered 404 bodies means an error page is produced exactly once.
    //
    // Every page 404 producer in this app returns `Response(null, { status: 404 })`,
    // so this loses nothing; the only non-null 404s are endpoint routes with
    // file extensions, which Step 1's `isStaticAssetRoute()` already skips.
    //
    // The rewritten response is assigned to `response` and FALLS THROUGH to
    // Steps 9-11 instead of returning (HOS-263): an early `return` here skipped
    // the CSP header, the noindex `X-Robots-Tag` and the cache-tag handling, so
    // every error page shipped without a policy.
    // HOS-3146: an agent gets the Markdown 404 instead (see `markdown-not-found.ts`).
    const md404 = await answerMarkdownNotFound({ response, isNestedPass, acceptHeader, locale });
    if (md404) {
        response = md404;
    } else if (response.status === 404 && response.body === null && !isNestedPass) {
        response = await context.rewrite('/404');
    }

    // Step 8b: A soft-deleted PUBLIC entity returns 410 Gone (the SEO desindex
    // signal — HOS-117 T-022 for accommodations/posts, HOS-256 for events/
    // destinations). Without this branch a 410 falls straight through with an
    // empty body — a blank page, no site chrome, i18n, or navigation. Render the
    // same styled error page for chrome, but FORCE the status back to 410:
    // Astro assigns `/404` a 404 status by convention, so a bare
    // `rewrite('/404')` would coerce the 410 → 404 and lose the desindex signal
    // (verified empirically); the re-wrap below only overrides the status line
    // while the body and headers pass through unchanged.
    //
    // Like the 404 branch above, the result falls through to Step 9 so the error
    // page gets the same CSP as every other HTML response (HOS-263). The
    // re-entered `/404` pass inside `context.rewrite()` hits Step 1's
    // `isStaticAssetRoute()` shortcut and never reaches Step 9 itself, which is
    // why the header has to be applied here, on the outer pass, after the rewrite.
    //
    // This branch intentionally uses `rendered.headers` and drops the original
    // 410 response's headers. That is safe ONLY because every current 410
    // producer (`alojamientos/[slug].astro`, `eventos/[slug].astro`,
    // `destinos/[...path].astro`, `experiencias/[slug].astro`,
    // `gastronomia/[slug].astro`, `publicaciones/[slug].astro`) returns
    // `new Response(null, { status: 410 })` with no headers — a future 410
    // producer that attaches headers (e.g. Cache-Control) would silently lose
    // them here.
    //
    // HOS-1868: same `body === null` guard as Step 8 and for the same reason. A
    // 410 reached through an inner rewrite already carries the rendered `/404`
    // body; rewriting it again from the outer pass was the other half of the
    // 508 double-rewrite. A body-less 410 (the only kind this app produces) is
    // unaffected. HOS-2015 adds the `isNestedPass` half: nested passes leave the
    // response raw so only the outermost pass renders the error page.
    if (response.status === 410 && response.body === null && !isNestedPass) {
        const rendered = await context.rewrite('/404');
        response = new Response(rendered.body, {
            status: 410,
            headers: rendered.headers
        });
    }

    // Step 9: Attach a Content-Security-Policy header (enforce mode, HOS-30 Phase 2,
    // T-020) to all HTML responses. The policy allows every inline <style>/<script>
    // by the sha256 of its own content, computed from the rendered body below.
    // The body is NOT modified — it is only read (HOS-369 WB0-1). The previous
    // implementation stamped a per-request nonce instead, which Cloudflare would
    // cache alongside the body and turn into a publicly readable token for the
    // whole TTL (spec §5.13 / D-9). A content hash cannot desynchronize from the
    // body it describes, cached or not.
    //
    // NOTE (HOS-74): this middleware runs per-request ONLY for SSR routes. A route
    // with `export const prerender = true` runs middleware just once — at build
    // time, to emit its static file; in production @astrojs/node `standalone`
    // serves that file straight off disk WITHOUT re-invoking middleware, so a
    // header set here never reaches it. `staticHeaders: true` only forwards the
    // headers Astro's native `security.csp` build feature registers, NOT this
    // hand-built header. That is why every content page was moved off `prerender`
    // onto this SSR path (HOS-74; the home page led the way under HOS-30 2.C). Do
    // NOT re-add `prerender` to any page that needs the CSP header — it will
    // silently ship with no policy. The `context.isPrerendered` term below is
    // unreachable for a served response (prerendered files bypass this middleware
    // at request time) and kept only as a defensive guard.
    const contentType = response.headers.get('content-type') ?? '';
    const isHtmlPage = contentType.includes('text/html') || context.isPrerendered;

    if (isHtmlPage) {
        const sentryDsn = import.meta.env.PUBLIC_SENTRY_DSN as string | undefined;
        const dedicatedCspReportUri = import.meta.env.PUBLIC_SENTRY_CSP_REPORT_URI as
            | string
            | undefined;
        // Only a sample of responses carry report-uri (Sentry quota, see
        // CSP_REPORT_SAMPLE_RATE). The policy itself is always sent.
        const sentryReportUri = resolveSentryReportUri({
            sentryDsn,
            dedicatedCspReportUri,
            sampled: isCspReportSampled()
        });

        // Hash sources for this exact response. They stay empty on the
        // defensive prerendered branch (HOS-74: no page currently opts into
        // `prerender`, so it is unreachable for a served response — prerendered
        // files bypass this middleware entirely at request time). Reading the
        // body there would consume the static file's stream, and a build-time
        // hash could not describe a body served straight off disk anyway.
        let scriptHashes: readonly string[] = [];

        if (!context.isPrerendered) {
            // SSR pages: read the rendered body, hash its inline blocks, and
            // hand back a Response over the SAME body — the HTML is never
            // modified. Content-Length is dropped defensively (re-encoding a
            // decoded string is byte-identical for valid UTF-8, but Node
            // recomputes it on send, so a stale value can never ship).
            const originalBody = await response.text();
            const collected = await collectCspHashes({ html: originalBody });
            scriptHashes = collected.scriptHashes;

            const newHeaders = new Headers(response.headers);
            newHeaders.delete('content-length');
            response = new Response(originalBody, {
                status: response.status,
                headers: newHeaders
            });
        }

        const directives = buildCspHeader({
            scriptHashes,
            apiUrl: (import.meta.env.PUBLIC_API_URL as string | undefined) ?? undefined,
            sentryReportUri,
            // Drop the external *.sentry.io connect-src when the first-party
            // Sentry tunnel is active (SPEC-181 follow-up).
            sentryTunnelEnabled: Boolean(import.meta.env.PUBLIC_SENTRY_TUNNEL),
            // HOS-2119: Umami lives on its own subdomain; allow its origin.
            umamiScriptUrl:
                (import.meta.env.PUBLIC_UMAMI_SCRIPT_URL as string | undefined) ?? undefined,
            // Dev-only CSP relaxations caused by Astro's ClientRouter behaving
            // differently under `astro dev` (see buildCspHeader JSDoc):
            // frame-src 'self' for the hidden same-origin iframe it uses to
            // prepare `client:only` islands. (style-src is shared with prod
            // since HOS-2576.)
            isDev: isDevelopment()
        });

        response.headers.set(CSP_HEADER_NAME, directives);
    }

    // Step 10: Mark staging-style hosts as non-indexable. The header takes
    // precedence over any permissive `robots.txt` so it's enough on its own
    // to keep search engines out while we share the real app on a subdomain
    // before the official launch.
    if (NOINDEX_HOSTS.length > 0) {
        const requestHost = context.url.hostname.toLowerCase();
        if (NOINDEX_HOSTS.includes(requestHost)) {
            response.headers.set('X-Robots-Tag', 'noindex, nofollow');
        }
    }

    // Step 10b (HOS-962, HOS-3146): a URL that negotiates on `Accept` (Step 5b)
    // says so in its HTML. See `negotiatesOnAccept`.
    if (negotiatesOnAccept({ path })) {
        response.headers.append('Vary', 'Accept');
    }

    // Step 11: Emit the `Cache-Tag` header so this response can be purged
    // selectively instead of by flushing the whole zone (HOS-369 W1-1, §5.5).
    //
    // Written here, after the render, rather than by the page that decided the
    // caching: layouts and nested components run their frontmatter after the
    // page's, so a header written in page frontmatter could not include what
    // they contribute. It is also written after the CSP branch above, which
    // REPLACES `response` with a new object — setting the header before that
    // point would drop it on the floor for every SSR HTML page.
    //
    // Only tagged, shared-cacheable responses get the header. An untagged
    // cacheable response is prevented upstream: `applyCacheHeaders` cannot
    // declare one (see `lib/cache/response-cache.ts`), and the static guard
    // `test/static-guards/cacheable-responses-declare-tags.guard.test.ts` fails
    // the build if any source file sets a public `Cache-Control` on its own.
    //
    // Cloudflare consumes and strips `Cache-Tag` before the response reaches the
    // visitor, so the entity slugs and ids inside it are never exposed and cost
    // the client nothing.
    //
    // Step 11a runs FIRST and can cancel all of it — see below.

    // Step 11a: Withdraw shared cacheability from a DEGRADED render (HOS-1154).
    //
    // Every listing calls `applyCacheHeaders()` in the opening lines of its
    // frontmatter, before the fetch it depends on has resolved; the error state
    // is derived a hundred lines later and the banner drawn a few hundred after
    // that. The header was therefore decided by a page that could not yet know
    // its own render was about to fail — and a degraded SSR page answers 200,
    // so nothing about the response object reveals it either. Left alone,
    // Cloudflare stored "No pudimos cargar…" under the catalog's full TTL and
    // kept serving it for up to 2h AFTER the API recovered, because tag purges
    // fire on entity writes and fixing an API is not a write.
    //
    // Here rather than at the 18 call sites, for the same reason the `Cache-Tag`
    // header is written here: this is the one place that runs after everything
    // the render decided, so it is the one place that cannot be forgotten. The
    // signal it reads is raised by the components that DRAW the failure state,
    // never by the pages — see `markResponseDegraded` in
    // `lib/cache/response-cache.ts` for why that is what makes it non-optional.
    //
    // Ordered before the tag emission on purpose: a demoted response must also
    // lose its `Cache-Tag`, and letting the demotion fall through to the check
    // below achieves that with one rule instead of two. Placed after the CSP
    // branch for the same reason Step 11 is — that branch REPLACES `response`.
    if (isResponseDegraded({ locals: context.locals })) {
        response.headers.set('Cache-Control', LISTING_PRIVATE_CONTROL);
    }

    // Step 11b: A page 404 is never cacheable (HOS-2578). It is a statement
    // about "right now": a listing published a minute later must not stay a
    // cached 404 in the browser for the zone's 4h Browser Cache TTL. The error
    // page carries no Cache-Control of its own, so Cloudflare would otherwise
    // apply its default. Runs before the tag emission so a 404 is never tagged
    // (`no-store` is not edge-cacheable). 410 keeps its own semantics (HOS-562).
    if (response.status === 404) {
        response.headers.set('Cache-Control', NO_STORE_CONTROL);
    }

    // Step 11c (HOS-354): the preview of an unpublished listing is reachable only with
    // its secret link: never stored, never indexed, and the link never travels in a
    // `Referer`. `/preview/` misses are covered by the path, so a dead link says the same.
    if (context.locals.listingPreview !== undefined || isListingPreviewPath({ path })) {
        applyListingPreviewHeaders({ headers: response.headers });
    }

    if (context.locals.cacheTags.size > 0) {
        const cacheControl = response.headers.get('Cache-Control');
        if (isEdgeCacheableControl({ cacheControl })) {
            const { header } = serializeCacheTags({ tags: context.locals.cacheTags });
            if (header !== null) {
                response.headers.set(CACHE_TAG_HEADER_NAME, header);
            }
        }
    }

    return response;
}
