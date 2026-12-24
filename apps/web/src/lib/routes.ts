/**
 * Centralized route segment constants for middleware and navigation.
 * Protected and auth route paths are defined here to avoid duplication.
 *
 * These constants are used by middleware-helpers.ts and any other module
 * that needs to identify route types at runtime.
 */

/**
 * URL path segments that require an authenticated session.
 * Checked against the second segment of the path: /{locale}/{segment}/...
 */
export const PROTECTED_SEGMENTS = ['mi-cuenta'] as const;

/**
 * URL path segments that belong to the authentication flow.
 * Checked against the second segment of the path: /{locale}/{segment}/...
 */
export const AUTH_SEGMENTS = ['auth'] as const;

/**
 * URL path segments where the session is parsed (if available) but NOT required.
 * Unlike PROTECTED_SEGMENTS, unauthenticated users are NOT redirected to login.
 * Used to pre-fill user info in forms (e.g. feedback) or to let pages run their
 * own in-page auth guard (e.g. /publicar/nueva).
 *
 * ## This list is a cache-safety boundary (HOS-369 W1-2a)
 *
 * Parsing the session here is what puts a value in `Astro.locals.user`, and the
 * SHELL reads it on every page it wraps: `Header.astro` hands `UserMenu` the
 * visitor's id, name, e-mail and avatar; `Footer.astro` hands `NewsletterForm`
 * their e-mail; `BaseLayout.astro` writes `<html data-user-authenticated>` and
 * forwards id/e-mail/name to the feedback host. Astro serializes island props
 * into the document, so all of that is TEXT IN THE HTML.
 *
 * A segment on this list therefore cannot be edge-cached, whatever its pages do:
 * even a perfectly session-blind page ships a personalized shell, and the cache
 * would hand one visitor's e-mail to the next for the whole TTL.
 *
 * The six public catalog families (`alojamientos`, `destinos`, `eventos`,
 * `publicaciones`, `gastronomia`, `experiencias`) were on this list because
 * their pages needed the visitor — for `FavoriteButton` state, review gates, and
 * the accommodation detail's conversation/price-alert/WhatsApp lookups. HOS-369
 * Wave B0 moved every one of those into the browser, so nothing under them
 * consumes the session any more and they were REMOVED. Two things follow, and
 * both are intended:
 *
 * - The shell renders its guest variant there. A signed-in visitor sees it for
 *   one frame until `UserMenu` resolves `/auth/me` — the behaviour that already
 *   applies on SSG/public routes and that `BaseLayout`/`MobileMenuIsland` both
 *   document. A cached page cannot know who you are; this is the cost of the
 *   cache, not a defect.
 * - Those routes stop issuing a `get-session` call per page view, which is a
 *   direct win on the highest-traffic paths in the app.
 *
 * `test/lib/cacheable-routes-parse-no-session.guard.test.ts` asserts the
 * invariant: no cacheable route family may appear here.
 */
export const SESSION_OPTIONAL_SEGMENTS = [
    'feedback',
    'guest',
    'publicar'
    // The retired venue and experience lead pages (the lead
    // landings, HOS-295) used to be listed here because both mounted the
    // ListingLead island, which pre-filled the visitor's name/email from
    // `Astro.locals.user`. HOS-690 removed that form from both landings — the
    // price is now sold with the page's own static content instead — so
    // neither page reads the session any more. They moved to
    // `CACHEABLE_ROUTE_FAMILIES` in
    // `test/lib/cacheable-routes-parse-no-session.guard.test.ts` instead of
    // staying here: a marketing landing that reads no session has no reason
    // to stay off the edge cache.
] as const;

/**
 * Locale-agnostic paths under a PROTECTED segment that are, despite their
 * prefix, public — because nothing lives there any more except a 301.
 *
 * HOS-1156 retired `/mi-cuenta/comercio/nuevo/` and its `{vertical}` child into
 * redirects to the public publish pages. Left protected, they would answer a
 * signed-out visitor with a 302 to login: an old bookmark would demand an
 * account before revealing that the page it points at no longer requires one,
 * which is the precise behaviour D-1 removed from the pages themselves.
 *
 * The exemption is safe because it is scoped to paths that render nothing. A URL
 * only belongs here when its page body is a redirect and nothing else — adding a
 * path that still reads data would silently un-protect it, so
 * `test/lib/public-redirect-paths.guard.test.ts` asserts each entry's file is a
 * pure redirect.
 *
 * Matched as a PREFIX of the path after the locale, so the `{vertical}` child is
 * covered by its parent's entry.
 */
export const PUBLIC_REDIRECT_PATHS = ['/mi-cuenta/comercio/nuevo'] as const;

/**
 * URL path prefixes that should bypass middleware entirely.
 * These are internal Astro/Vite asset routes and common static files.
 */
export const STATIC_PREFIXES = ['/_astro/', '/favicon', '/api/'] as const;

/**
 * URL path prefixes that live OUTSIDE the `/{lang}/` tree on purpose, and must
 * therefore never be 301-redirected into it.
 *
 * There are four today, `/qr/`, `/go/`, `/r/` and `/grupo/`, for the same reason: the
 * URL is handed out once and can never acquire a locale afterwards.
 *
 * `/grupo/` (HOS-2277) carries the invite link of a named group reservation
 * (`/grupo/<32 hex>/`) that an organizer pastes into a chat. It is five letters, so it is
 * not locale-shaped and would be redirected intact to `/es/grupo/...`, which does not exist.
 * The route negotiates the locale from `Accept-Language` and redirects to the localized page,
 * `/{lang}/grupo/<token>/` (HOS-3194), which is the one that renders.
 *
 * `/r/` (HOS-3056) carries the referral links (`/r/AB3K9X2Q/`) customers share.
 * One letter is not locale-shaped, so it would be redirected intact to
 * `/es/r/…/` rather than eaten, but the link is shared across languages and the
 * redirect would cost an extra hop; the signup page it ends on is localized by
 * the API from `Accept-Language`.
 *
 * `/go/` (HOS-2359) carries the presentation short links (`/go/aloj-wa/`) that
 * the team pastes into WhatsApp and other networks. It is two letters, so it
 * falls into exactly the same trap described below for `qr`.
 *
 * `/qr/`: a QR code is printed on a physical sign
 * and has no language — the URL is set in ink and cannot be changed afterwards,
 * which is the whole reason the slug is indirected through a database row in
 * the first place. Prefixing it with a locale would mean choosing, at print
 * time, which language every future scanner reads the site in.
 *
 * **Removing `/qr/` from this list breaks the route, it does not merely slow it
 * down.** `qr` is a two-letter segment, so it matches `LOCALE_SHAPED_SEGMENT`
 * in `middleware-helpers.ts` and is treated as a request for an unsupported
 * LANGUAGE rather than as a path segment. That branch REPLACES the segment, so
 * `/qr/Live2345/` resolves to `restOfPath = /Live2345/` and redirects to
 * `/es/Live2345/` — a 404 with the `qr` eaten, not `/es/qr/Live2345/`. Any
 * future entry here shorter than three characters inherits the same trap; a
 * longer one would merely be redirected intact.
 *
 * These paths are exempt from the locale redirect ONLY. Every other middleware
 * step still runs for them — in particular the trailing-slash normalisation and
 * the 404 rewrite, so a slug that does not resolve reaches the real site 404
 * page instead of a blank body (HOS-981).
 */
export const LANGUAGE_NEUTRAL_PREFIXES = ['/qr/', '/go/', '/r/', '/grupo/'] as const;

/** Type representing a protected route segment. */
export type ProtectedSegment = (typeof PROTECTED_SEGMENTS)[number];

/** Type representing an auth route segment. */
export type AuthSegment = (typeof AUTH_SEGMENTS)[number];

// ---------------------------------------------------------------------------
// SPEC-113: Profile completion flow routes
// ---------------------------------------------------------------------------

/**
 * Sub-path of the profile completion form (under /{locale}/mi-cuenta/).
 * Whitelisted in the middleware guard so the user can actually submit the form.
 */
export const PROFILE_COMPLETION_SEGMENT = 'completar-perfil' as const;

/**
 * Sub-path of the set-password form (under /{locale}/mi-cuenta/).
 * Whitelisted in the middleware guard so the user can submit or skip.
 */
export const SET_PASSWORD_SEGMENT = 'agregar-contrasena' as const;

/**
 * Sub-path of the change-password form (under /{locale}/mi-cuenta/).
 * Used by venue/experience owners who must rotate their password on first login (SPEC-239 T-041).
 * Whitelisted in the middleware guard analogously to SET_PASSWORD_SEGMENT.
 */
export const CHANGE_PASSWORD_SEGMENT = 'cambiar-contrasena' as const;

/**
 * Path (under /{locale}/) of the "AI assistants" panel inside "Mi cuenta",
 * where a user reviews and disconnects MCP connections (HOS-2184 T-028).
 * The OAuth consent page links here before the page exists.
 */
export const AI_ASSISTANTS_PATH = 'mi-cuenta/asistentes-ia' as const;

/**
 * Entry of «Mis promociones» in the «Comer y salir» area (HOS-2770): a page
 * that redirects to the promos section of the owner's venue editor, or to the
 * venue list. See `lib/venue/venue-promotions-entry.ts`.
 */
export const VENUE_PROMOTIONS_ENTRY_PATH = 'mi-cuenta/comercio/promociones' as const;

/**
 * Entry of «Mis promociones» in the «Experiencias» area (HOS-2705): a page that
 * only redirects to the promos section of the owner's only experience, or to the
 * experience list. Same shape as {@link VENUE_PROMOTIONS_ENTRY_PATH}.
 */
export const EXPERIENCE_PROMOTIONS_ENTRY_PATH =
    'mi-cuenta/comercio/promociones-experiencias' as const;

/**
 * Role values that skip the profile completion + set-password checks.
 * Admins and super-admins bypass the flow per spec §3.5.
 */
export const PROFILE_COMPLETION_BYPASS_ROLES = ['admin', 'super_admin'] as const;

/** Type for roles that bypass profile completion. */
export type ProfileCompletionBypassRole = (typeof PROFILE_COMPLETION_BYPASS_ROLES)[number];

/**
 * Path segments that live under `SESSION_OPTIONAL_SEGMENTS` (auth NOT required
 * at middleware level) but DO need to enforce the profile-completion guard
 * when the visitor IS signed in.
 *
 * Spec §3.4 mandates that "any other protected route" funnels the user back
 * to the completion form. Segments like `publicar` aren't in
 * `PROTECTED_SEGMENTS` because anonymous visitors are allowed to land on
 * them (the page itself shows a sign-in prompt), but a signed-in user with
 * `profile_completed = FALSE` must still be bounced back to
 * `completar-perfil`. Without this list, a user who closed the tab mid-form
 * could sneak into the host onboarding flow.
 *
 * The retired venue and experience lead pages are
 * deliberately NOT here (HOS-295). They are a top-of-funnel capture form that
 * creates no entity under the visitor's account and works fully anonymously;
 * bouncing a signed-in visitor with an incomplete profile off them would leave
 * them strictly worse off than a logged-out one, who can just submit.
 */
export const PROFILE_COMPLETION_REQUIRED_SESSION_OPTIONAL_SEGMENTS = ['publicar'] as const;
