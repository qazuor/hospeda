/**
 * HOS-2766 — the two Better Auth surfaces and the names that tell them apart.
 *
 * The web and the admin keep independent sessions: each has its own Better
 * Auth instance, cookie prefix and secret, all mounted on the same API. This
 * module holds the vocabulary every app shares so the API, the admin client
 * and the e2e suite never spell these strings by hand.
 */

/** The apps a Better Auth session can belong to. */
export const AUTH_SURFACES = ['web', 'admin'] as const;

/** The app a Better Auth session belongs to. */
export type AuthSurface = (typeof AUTH_SURFACES)[number];

/**
 * Header the admin app sends on every API call that is not under
 * `/api/v1/admin/*`, so the API resolves the admin session for it. Spoofing it
 * only selects which of the caller's own cookies is read.
 */
export const AUTH_SURFACE_HEADER = 'x-hospeda-surface';

/** Base path of the web Better Auth instance (unchanged; MCP and mobile depend on it). */
export const WEB_AUTH_BASE_PATH = '/api/auth';

/** Base path of the admin Better Auth instance. */
export const ADMIN_AUTH_BASE_PATH = '/api/admin-auth';
