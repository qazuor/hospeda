/**
 * @file auth-admin.ts
 * @description The admin panel's Better Auth instance (HOS-2766 §6.3).
 *
 * The admin keeps its own session, cookie prefix and secret, separate from the
 * web. It only signs staff in and out: every Better Auth endpoint outside
 * {@link ADMIN_AUTH_ALLOWED_PATHS} is switched off with `disabledPaths`.
 */

/**
 * The only Better Auth endpoints the admin instance serves over HTTP.
 */
export const ADMIN_AUTH_ALLOWED_PATHS = [
    '/sign-in/email',
    '/sign-out',
    '/get-session',
    '/ok',
    '/error'
] as const;

/**
 * Every Better Auth 1.7.25 endpoint of the admin instance that is not in
 * {@link ADMIN_AUTH_ALLOWED_PATHS}. Better Auth answers 404 for them.
 *
 * - Account lifecycle (sign-up, reset, verification, social, profile edits):
 *   the admin has none; it lives on the web.
 * - `/list-sessions` and `/revoke-*`: Better Auth lists and deletes sessions
 *   per USER without looking at the app, so from the admin they would reach
 *   the web's sessions.
 * - `/verify-password` (not in the spec's list, found by enumerating the
 *   instance): a password oracle the admin does not need.
 * - `/delete-user/callback`: it carries no path parameter, so unlike the
 *   entries of {@link ADMIN_AUTH_PARAMETRISED_PATHS} it CAN be disabled.
 * - The `admin()` plugin endpoints (`/admin/*`): the plugin stays installed
 *   for its ban gate in `session.create.before` and its `role` field, but its
 *   HTTP endpoints are not used by the panel (bans go through
 *   `POST /api/v1/admin/users/{id}/ban`), so they are switched off too.
 *
 * `auth-admin.disabled-paths.test.ts` fails when a Better Auth upgrade adds an
 * endpoint that is in none of the three lists.
 */
export const ADMIN_AUTH_DISABLED_PATHS = [
    '/sign-up/email',
    '/request-password-reset',
    '/reset-password',
    '/send-verification-email',
    '/verify-email',
    '/sign-in/social',
    '/update-user',
    '/change-email',
    '/change-password',
    '/set-password',
    '/delete-user',
    '/delete-user/callback',
    '/list-sessions',
    '/revoke-session',
    '/revoke-sessions',
    '/revoke-other-sessions',
    '/update-session',
    '/link-social',
    '/unlink-account',
    '/list-accounts',
    '/refresh-token',
    '/get-access-token',
    '/account-info',
    '/verify-password',
    '/admin/ban-user',
    '/admin/create-user',
    '/admin/get-user',
    '/admin/has-permission',
    '/admin/impersonate-user',
    '/admin/list-user-sessions',
    '/admin/list-users',
    '/admin/remove-user',
    '/admin/revoke-user-session',
    '/admin/revoke-user-sessions',
    '/admin/set-role',
    '/admin/set-user-password',
    '/admin/stop-impersonating',
    '/admin/unban-user',
    '/admin/update-user'
] as const;

/**
 * Endpoints with a path parameter. Better Auth matches `disabledPaths` by
 * exact equality of the normalized path (`better-auth/dist/api/index.mjs`),
 * so these cannot be switched off. They are inert on the admin instance: it
 * has no social providers (`/callback/:id`) and no `sendResetPassword`
 * (`/reset-password/:token`). Documented blind spot of the fail-closed test.
 */
export const ADMIN_AUTH_PARAMETRISED_PATHS = ['/callback/:id', '/reset-password/:token'] as const;
