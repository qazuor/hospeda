/**
 * @file auth-admin.ts
 * @description The admin panel's Better Auth instance (HOS-2766 §6.3).
 *
 * The admin keeps its own session, cookie prefix and secret, separate from the
 * web. It only signs staff in and out: every Better Auth endpoint outside
 * {@link ADMIN_AUTH_ALLOWED_PATHS} is switched off with `disabledPaths`.
 *
 * What it does NOT have, on purpose (D-2): social providers, `expo()`, the MCP
 * OAuth plugins, sign-up, the reset and verification mails. What it keeps:
 * `admin()` (its ban gate in `session.create.before` and the `role` field
 * Better Auth validates), the sandbox guard, and the session surface guard
 * (§6.5), which refuses a session minted by the web.
 */

import { ADMIN_AUTH_BASE_PATH, resolveAuthCookiePrefix } from '@repo/config';
import { RoleEnum } from '@repo/schemas';
import { betterAuth } from 'better-auth';
import { admin } from 'better-auth/plugins';
import { env } from '../utils/env';
import { resolveAdminOrigin } from './admin-origin-guard';
import { adminPluginRoles } from './auth-admin-access';
import { buildBaseAuthOptions } from './auth-base-options';
import { createIsolatedRateLimitStorage } from './auth-rate-limit-storage';
import { createSandboxAccountAuthGuard } from './auth-sandbox-guard';
import { ADMIN_SESSION_POLICY } from './auth-session-policy';
import { createSessionSurfaceGuard } from './auth-session-surface-guard';
import { readSandboxAccountFlag } from './sandbox-account';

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

/**
 * Input for {@link buildAdminAuth}. RO-RO.
 */
export interface BuildAdminAuthInput {
    /**
     * Forces Better Auth's rate limiter on or off. Omitted in production, so
     * Better Auth's default applies (on only when `NODE_ENV` is production);
     * the integration test sets it to exercise AC-11.
     */
    readonly rateLimitEnabled?: boolean;
}

/**
 * Builds the admin panel's Better Auth instance.
 *
 * @param input - {@link BuildAdminAuthInput}
 * @returns The Better Auth instance (see {@link AdminAuthInstance}).
 * @throws Error if HOSPEDA_BETTER_AUTH_ADMIN_SECRET is not set
 */
export function buildAdminAuth({ rateLimitEnabled }: BuildAdminAuthInput = {}) {
    const secret = env.HOSPEDA_BETTER_AUTH_ADMIN_SECRET;
    if (!secret) {
        throw new Error(
            'HOSPEDA_BETTER_AUTH_ADMIN_SECRET environment variable is required. ' +
                'Generate one with: openssl rand -base64 32'
        );
    }

    // HOS-2766 I-2: the admin instance trusts the admin origin ONLY. The web
    // origin and the mobile deep link would let a page there drive the admin
    // instance with a staff member's cookie.
    const adminOrigin = resolveAdminOrigin({ adminUrl: env.HOSPEDA_ADMIN_URL });
    if (!adminOrigin) {
        throw new Error('HOSPEDA_ADMIN_URL must be a valid http(s) URL to trust the admin origin.');
    }

    const base = buildBaseAuthOptions({
        surface: 'admin',
        trustedOrigins: [adminOrigin],
        secret,
        basePath: ADMIN_AUTH_BASE_PATH,
        cookiePrefix: resolveAuthCookiePrefix({
            deployEnv: env.HOSPEDA_DEPLOY_ENV,
            surface: 'admin'
        }),
        accountLifecycle: false,
        sessionPolicy: ADMIN_SESSION_POLICY
    });

    return betterAuth({
        ...base,
        emailAndPassword: { ...base.emailAndPassword, disableSignUp: true },
        disabledPaths: [...ADMIN_AUTH_DISABLED_PATHS],
        rateLimit: {
            customStorage: createIsolatedRateLimitStorage(),
            ...(rateLimitEnabled === undefined ? {} : { enabled: rateLimitEnabled })
        },
        plugins: [
            admin({
                defaultRole: RoleEnum.USER,
                adminRoles: [RoleEnum.SUPER_ADMIN, RoleEnum.ADMIN],
                roles: adminPluginRoles
            }),
            createSandboxAccountAuthGuard({
                readSandboxFlag: readSandboxAccountFlag,
                basePath: ADMIN_AUTH_BASE_PATH
            }),
            createSessionSurfaceGuard({ surface: 'admin' })
        ]
    });
}

/** The admin panel's Better Auth instance type. */
export type AdminAuthInstance = ReturnType<typeof buildAdminAuth>;

let adminAuthInstance: AdminAuthInstance | null = null;

/**
 * Returns the admin Better Auth instance, building it on first use.
 *
 * Lazy so importing this module never reads `env` before `validateApiEnv()`.
 *
 * @returns The singleton {@link AdminAuthInstance}.
 */
export function getAdminAuth(): AdminAuthInstance {
    if (!adminAuthInstance) {
        adminAuthInstance = buildAdminAuth();
    }
    return adminAuthInstance;
}

/**
 * Drops the cached admin instance so the next {@link getAdminAuth} rebuilds
 * it. For tests.
 */
export function resetAdminAuth(): void {
    adminAuthInstance = null;
}
