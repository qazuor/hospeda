/// <reference path="../.astro/types.d.ts" />
/// <reference types="astro/client" />

/**
 * Flattened translation dictionaries delivered to the browser, keyed by locale
 * (`{ es: { "nav.home": "Inicio", … } }`).
 *
 * Filled by the two hashed, immutable classic scripts that `I18nClientData.astro`
 * links from `<head>` and `src/pages/i18n/[file].js.ts` serves (HOS-369 Wave D):
 * a parser-blocking critical part and a deferred rest, both merging into the
 * same per-locale object (HOS-2572).
 * `getClientLocaleDict` in `src/lib/i18n.ts` reads it SYNCHRONOUSLY while
 * islands render — do not replace it with anything asynchronous.
 *
 * Optional because it is absent until that script executes (and in any test
 * that does not seed it); every reader must handle the missing case by falling
 * back to the key's own fallback string.
 */
interface Window {
    __HOSPEDA_I18N__?: Record<string, Record<string, string>>;

    /**
     * URL of the hashed, immutable icon sprite the current deployment serves
     * (`/icons/sprite.<8 hex>.svg`), assigned by the inline classic script
     * `IconSpriteClientData.astro` emits from `<head>` and served by
     * `src/pages/icons/[file].svg.ts` (HOS-369 W3-6).
     *
     * `@repo/icons` reads it ONCE, on its first sprite lookup, so islands emit
     * the same `<use>` references the server did instead of re-inlining every
     * glyph on hydration.
     *
     * Optional because it is absent until that script executes (and in any test
     * that does not seed it); with it missing the wrappers render inline, which
     * is correct — just heavier.
     */
    __HOSPEDA_ICON_SPRITE__?: string;
}

/**
 * Augment Astro's App namespace with custom types for request-scoped locals.
 * Provides full type safety for data populated by middleware and consumed in pages.
 */
declare namespace App {
    interface Locals {
        /** Initial newsletter eligibility from the protected profile-status response. */
        canChooseProfileNewsletter?: boolean;
        /** Terms already accepted when claiming the account (HOS-354), same response. */
        termsAccepted?: boolean;
        /**
         * Current middleware pass depth for this request; depth 1 is the
         * initial pass and greater than 1 means an Astro rewrite pass.
         */
        middlewarePassDepth?: number;

        /**
         * The validated locale for the current request, extracted from the URL path.
         * Always a supported locale (es | en | pt) — guaranteed by middleware.
         */
        locale: 'es' | 'en' | 'pt';

        /**
         * The authenticated user, or null for unauthenticated requests.
         * Populated by the auth middleware for protected routes, auth routes,
         * and Server Island requests.
         */
        user: {
            /** Unique user identifier */
            readonly id: string;
            /** User's display name */
            readonly name: string;
            /** User's email address */
            readonly email: string;
            /**
             * Every role the user holds (USER, HOST, VENUE_OWNER, ADMIN,
             * SUPER_ADMIN, CLIENT_MANAGER, EDITOR, SPONSOR).
             *
             * HOS-296 replaced the former single `role` scalar with this set:
             * one account can wear several hats at once and there is
             * deliberately no derived "primary role" — every gate must ask
             * "does the user hold role X", never "is the user's role X".
             * Populated by middleware from `GET /api/v1/public/auth/me`
             * (`data.actor.roles`); Better Auth's `get-session` no longer
             * carries any role at all.
             *
             * Empty only when the payload was unexpectedly malformed — treat
             * that defensively as the lowest-privilege case.
             *
             * Used by AccountLayout to gate "Mis propiedades" in the
             * sidebar to host-tier roles (SPEC-143 Finding #12 — parity
             * with the top-right UserMenu predicate).
             */
            readonly roles: readonly string[];
            /**
             * Every granular permission the actor holds, from the same
             * `/api/v1/public/auth/me` payload as `roles`.
             *
             * Roles cannot stand in for this (HOS-374 OQ-1): the "trusted
             * editor" is two per-user grants in `user_permission`
             * (`*_PUBLISH_OWN`, `*_DELETE_OWN`) layered on the plain `EDITOR`
             * role, deliberately not a role of its own. A gate that must tell
             * a plain editor from a trusted one can only ask this set.
             *
             * Empty when the payload was malformed — treat that defensively as
             * the lowest-privilege case, exactly like `roles`.
             */
            readonly permissions: readonly string[];
            /**
             * Avatar URL from the actor (`users.image`), or null when the user
             * has no avatar. Forwarded by middleware so SSR surfaces (header,
             * account dashboard) can render the avatar instead of falling back
             * to initials (BETA-32).
             */
            readonly image: string | null;
            /**
             * Whether this account owns a `host_trades` directory listing
             * (H-158), from the same `/api/v1/public/auth/me` payload.
             *
             * Neither `roles` nor `permissions` can answer this: an approved
             * provider is an ordinary account with no role change and no
             * `HOST_TRADE_*` permission (HOS-278 AC-7). It rides on the
             * session so `AccountLayout` can gate the "Mi ficha de proveedor"
             * entry without asking the API — that question was briefly a
             * blocking round-trip on all 123 pages the layout wraps.
             *
             * `false` on a malformed payload: hiding a nav entry is the
             * lowest-privilege reading, and the panel behind it is authorised
             * server-side by row ownership regardless.
             */
            readonly ownsHostTradeListing: boolean;
            /**
             * Web language saved on the account (HOS-3226), `null` when none
             * was ever chosen. From `/auth/me` `languageWeb`.
             */
            readonly languageWeb?: import('@/lib/i18n').SupportedLocale | null;
            /**
             * Whether the account owns a LIVE partner listing (HOS-2551): not
             * revoked, not soft-deleted. From `/auth/me` `ownsPartner`; `false`
             * on a malformed payload, like `ownsHostTradeListing`.
             */
            readonly ownsPartner: boolean;
            /** Set while an operator is inside this customer's account (HOS-354). */
            readonly actingAs?: { readonly expiresAt: string };
            /**
             * Force-password-change flag (SPEC-239), from the same
             * `/api/v1/public/auth/me` payload (`actor.mustChangePassword`).
             *
             * The middleware's step 7.2 gate redirects to
             * `/mi-cuenta/cambiar-contrasena/` while it is `true`, and that page
             * reads it to pick forced vs voluntary copy (HOS-2431). `false` on a
             * malformed payload.
             */
            readonly mustChangePassword: boolean;
        } | null;

        /**
         * Cloudflare cache tags collected while rendering this response.
         *
         * Middleware creates the set before `next()` and serializes it into the
         * `Cache-Tag` response header afterwards, so any frontmatter that runs
         * during the render — page, layout or component — can contribute to it
         * without having to own the header itself (HOS-369 W1-1).
         *
         * Holds tags that are ALREADY namespaced by deployment environment
         * (`prod:list-accom`, not `list-accom` — HOS-369 W1-2). The prefix is
         * added by `declareCacheTags` on the way in, so middleware only has to
         * serialize, and so a tag that becomes unusable once prefixed is caught
         * while the response can still be demoted.
         *
         * Do NOT write to this directly from a page. Go through
         * `applyCacheHeaders` (`src/lib/cache/response-cache.ts`), which is the
         * only thing that may declare a response edge-cacheable, and which
         * cannot do so without being handed the tags that will purge it.
         */
        cacheTags: Set<string>;

        /**
         * Whether this render produced a DEGRADED page — one showing a failure
         * state (an error banner) instead of the content it was asked for
         * (HOS-1154).
         *
         * The counterpart to {@link cacheTags}, and collected the same way and
         * for the same reason: a listing decides its cacheability in the FIRST
         * lines of its frontmatter, long before the fetch it depends on has
         * resolved. Nothing the page could write at that point knows whether
         * the render is about to fail, so the answer has to arrive later, from
         * whatever part of the render discovers it — and middleware applies it
         * after `next()`, when it is finally known.
         *
         * Degraded SSR answers **200 OK** (the page rendered; its data did
         * not), so status alone cannot carry this. Without the flag Cloudflare
         * stored "No pudimos cargar…" under the catalog's full TTL and kept
         * serving it for up to 2h after the API recovered — tag purges fire on
         * entity WRITES, and fixing an API is not a write.
         *
         * Do NOT set this from a page. It is raised by the components that draw
         * the failure state (`markResponseDegraded` in
         * `src/lib/cache/response-cache.ts`), which is what makes it impossible
         * for a page to render an error and forget to degrade: the mark lives
         * inside the thing being rendered, not in a step someone has to
         * remember.
         */
        responseDegraded: boolean;

        /**
         * Set only while a detail page renders as a PREVIEW of an unpublished
         * listing (HOS-354): the `.../{slug}/preview/` route validates the link,
         * fills this and rewrites to the real detail page. It is visitor
         * independent (the link decides it, never the session). Its presence makes
         * the response private and non-indexable; see `lib/listing-preview`.
         */
        listingPreview?: import('./lib/listing-preview/listing-preview').ListingPreviewData;

        // NOTE (HOS-369 WB0-1): there is deliberately no `cspNonce` here
        // anymore. Inline scripts/styles are allowed by the sha256 of their own
        // content, computed per response in middleware — a nonce that reaches
        // the Cloudflare cache is a publicly readable token for the whole TTL
        // (spec §5.13 / D-9). Do not reintroduce it.
    }
}
