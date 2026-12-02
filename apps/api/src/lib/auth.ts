/**
 * Better Auth core configuration.
 *
 * Provides self-hosted authentication with cookie-based sessions,
 * email/password auth with bcrypt hashing, social OAuth providers,
 * admin plugin for roles and ban management, and email integration.
 *
 * Uses lazy initialization to ensure the database is ready before
 * creating the auth instance.
 *
 * @module auth
 */

import { expo } from '@better-auth/expo';
import { AnalyticsEvents } from '@repo/analytics';
import { resolveAuthCookiePrefix } from '@repo/config';
import {
    accounts,
    and,
    asc,
    conversations,
    eq,
    getDb,
    isNull,
    sessions,
    userRole,
    users,
    verifications
} from '@repo/db';
import {
    createEmailClient,
    RESET_PASSWORD_EMAIL_SUBJECT,
    ResetPasswordTemplate,
    VERIFY_EMAIL_SUBJECT,
    VerifyEmailTemplate
} from '@repo/email';
import { createLogger } from '@repo/logger';
import { RoleEnum } from '@repo/schemas';
import { compare, hash } from 'bcryptjs';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { admin } from 'better-auth/plugins';
import { claimPartnerOnEmailVerification } from '../services/partner-application/partner-claim.service';
import {
    AUTH_EMAIL_KEYS,
    buildAppEmailLayout,
    buildTransactionalAttribution
} from '../utils/email-attribution';
import { sendAppEmail } from '../utils/email-sender';
import { env } from '../utils/env';
import { captureServerAnalyticsEvent } from './analytics-client';
import { adminPluginRoles } from './auth-admin-access';
import { resolveCookieDomain } from './auth-cookie-domain';
import { isUserSoftDeleted } from './auth-deleted-user-guard';
import { buildMcpOAuthConfig } from './auth-mcp-oauth';
import { getMcpOAuthAdapterSchema } from './auth-mcp-oauth-schema';
import { recordPasswordResetForAiConnections } from './auth-password-reset-ai-review';
import { createSandboxAccountAuthGuard } from './auth-sandbox-guard';
import { captureSignupCompleted, resolveSignInVisitor } from './auth-signup-analytics';
import { grantBaselineUserRole } from './auth-signup-baseline-role';
import { parseTrustedOriginsFromConfig } from './auth-trusted-origins';
import { AUTH_BASE_PATH } from './mcp-well-known';
import { readSandboxAccountFlag } from './sandbox-account';
import { resolveSessionAuthMethod } from './session-auth-method';
import { resolveVerificationUrl } from './verification-callback';

const logger = createLogger('auth');

/** Bcrypt salt rounds for password hashing */
const BCRYPT_SALT_ROUNDS = 12;

/** Session expiry: 7 days in seconds */
const SESSION_EXPIRES_IN = 60 * 60 * 24 * 7;

/** Session refresh threshold: 1 day in seconds */
const SESSION_UPDATE_AGE = 60 * 60 * 24;

/** Cookie cache duration: 5 minutes in seconds */
const COOKIE_CACHE_MAX_AGE = 5 * 60;

/**
 * Maximum number of concurrent active sessions per user.
 *
 * When a new session is created and the user already has this many active
 * sessions, the oldest session (by `createdAt`) is deleted automatically
 * (FIFO eviction). This prevents unbounded session accumulation from
 * forgotten log-ins on multiple devices.
 *
 * Value chosen to accommodate legitimate multi-device usage (phone, tablet,
 * desktop, work computer) while bounding the attack surface.
 */
const MAX_SESSIONS_PER_USER = 10;

function resolveAnalyticsUserType(
    roles: readonly (string | null | undefined)[]
): 'staff' | 'owner' | 'tourist' {
    if (
        roles.includes(RoleEnum.ADMIN) ||
        roles.includes(RoleEnum.CLIENT_MANAGER) ||
        roles.includes(RoleEnum.SUPER_ADMIN) ||
        roles.includes(RoleEnum.EDITOR)
    ) {
        return 'staff';
    }
    if (
        roles.includes(RoleEnum.HOST) ||
        roles.includes(RoleEnum.VENUE_OWNER) ||
        roles.includes(RoleEnum.EXPERIENCE_OWNER)
    ) {
        return 'owner';
    }
    return 'tourist';
}

/** Default user settings for new signups */
const DEFAULT_USER_SETTINGS = {
    notifications: {
        enabled: true,
        allowEmails: true,
        allowSms: false,
        allowPush: false
    }
} as const;

/**
 * Concrete type of the configured Better Auth instance.
 *
 * Derived from {@link buildAuth} (not `ReturnType<typeof betterAuth>`) so it
 * preserves the admin + expo plugin surface and the user `additionalFields`.
 * Better Auth 1.6 made `Auth` invariant over its options object, so the
 * generic `Auth<BetterAuthOptions>` no longer accepts a concrete instance
 * (TS2322 on `api.signInSocial`, "Property 'banned' is missing").
 */
type AuthInstance = ReturnType<typeof buildAuth>;

/** Lazy-initialized Better Auth instance */
let authInstance: AuthInstance | null = null;

/**
 * Returns the Better Auth instance, creating it on first call.
 *
 * Uses lazy initialization because the database must be initialized
 * via `initializeDb()` before the auth instance can be created.
 * The auth instance is cached as a singleton for subsequent calls.
 *
 * @returns Better Auth instance configured for the Hospeda platform
 * @throws Error if HOSPEDA_BETTER_AUTH_SECRET is not set
 *
 * @example
 * ```typescript
 * import { getAuth } from '../lib/auth';
 *
 * // Mount auth handler on Hono app
 * app.on(['POST', 'GET'], '/api/auth/*', (c) => {
 *   return getAuth().handler(c.req.raw);
 * });
 * ```
 */
export function getAuth(): AuthInstance {
    if (!authInstance) {
        authInstance = buildAuth();
    }

    return authInstance;
}

/**
 * Builds the configured Better Auth instance.
 *
 * Extracted from {@link getAuth} so its concrete return type is captured by
 * {@link AuthInstance} (with the admin + expo plugins and user
 * `additionalFields`) instead of being widened to the generic
 * `Auth<BetterAuthOptions>`. Called once, lazily, by `getAuth`.
 *
 * @throws Error if HOSPEDA_BETTER_AUTH_SECRET is not set
 */
function buildAuth() {
    const secret = env.HOSPEDA_BETTER_AUTH_SECRET;
    if (!secret) {
        throw new Error(
            'HOSPEDA_BETTER_AUTH_SECRET environment variable is required. ' +
                'Generate one with: openssl rand -base64 32'
        );
    }

    const baseURL = env.HOSPEDA_API_URL;

    // HOS-955: the session cookie NAME is per deployment, keyed on
    // HOSPEDA_DEPLOY_ENV. Unset on a deployed instance means the default name,
    // which on staging silently brings back the cross-environment clobbering.
    if (env.NODE_ENV === 'production' && !env.HOSPEDA_DEPLOY_ENV) {
        logger.warn(
            'HOSPEDA_DEPLOY_ENV is not set: using the default auth cookie name. ' +
                'On staging this shares the session cookie with production — set it to "preview" ' +
                '(and the same value on the web app).'
        );
    }

    // HOS-2184: OAuth 2.1 authorization server for the MCP server. With
    // HOSPEDA_MCP_ENABLED off this is empty and the options below are exactly
    // what they were before (no extra plugin, no `disabledPaths` key).
    const mcpOAuth = buildMcpOAuthConfig({
        enabled: env.HOSPEDA_MCP_ENABLED,
        resourceUrl: env.HOSPEDA_MCP_RESOURCE_URL,
        siteUrl: env.HOSPEDA_SITE_URL
    });

    return betterAuth({
        secret,
        baseURL,
        basePath: AUTH_BASE_PATH,
        ...(mcpOAuth.enabled ? { disabledPaths: [...mcpOAuth.disabledPaths] } : {}),

        database: drizzleAdapter(getDb(), {
            provider: 'pg',
            schema: {
                user: users,
                session: sessions,
                account: accounts,
                verification: verifications,
                // HOS-2184: the jwt() + oauthProvider() tables, only when those
                // plugins are registered (flag off → the four core tables only).
                ...(mcpOAuth.enabled ? getMcpOAuthAdapterSchema() : {})
            }
        }),

        user: {
            fields: {
                name: 'displayName'
            },
            /**
             * HOS-296 — there is deliberately NO `role` field here any more.
             *
             * `additionalFields` is a COLUMN MAPPING: it declares extra columns
             * of `users` for Better Auth to expose on the session user object.
             * `users.role` was dropped, so there is nothing left to map, and a
             * related table (`user_role`) cannot be flattened through this
             * mechanism at all.
             *
             * The role set reaches consumers the same way billing entitlements
             * already do — resolved per request in `actorMiddleware` and served
             * by `GET /api/v1/public/auth/me` (OQ-4, actor-only). Do NOT try to
             * put it back here, and do NOT reach for Better Auth's
             * `customSession` plugin: that was evaluated and rejected in §7.1
             * (it interacts badly with the already-enabled `session.cookieCache`
             * below, which would serve stale roles after a grant).
             */
            additionalFields: {
                slug: {
                    type: 'string',
                    required: false
                },
                settings: {
                    type: 'string',
                    required: false
                },
                visibility: {
                    type: 'string',
                    required: false
                },
                lifecycleState: {
                    type: 'string',
                    required: false
                },
                /**
                 * SPEC-239 T-041: Force-password-change flag.
                 * Set to true when a venue or experience owner account is provisioned so the
                 * owner must choose a personal password on first login. Cleared by
                 * the change-password endpoint once the new password is accepted.
                 * Exposed here as an additionalField so the session user object
                 * carries the flag; the mustChangePasswordGate middleware reads it
                 * from `c.get('user')` without an extra DB round-trip per request.
                 */
                mustChangePassword: {
                    type: 'boolean',
                    required: false
                }
            }
        },

        session: {
            additionalFields: {
                authMethod: { type: 'string', required: false, input: false }
            },
            cookieCache: {
                enabled: true,
                maxAge: COOKIE_CACHE_MAX_AGE
            },
            expiresIn: SESSION_EXPIRES_IN,
            updateAge: SESSION_UPDATE_AGE
        },

        emailAndPassword: {
            enabled: true,
            // Require users to verify their email address before they can sign in.
            // Better Auth blocks sign-in attempts for unverified accounts and
            // returns an EMAIL_NOT_VERIFIED error so the frontend can guide them
            // back to the verification flow.
            requireEmailVerification: true,
            password: {
                hash: async (password: string) => hash(password, BCRYPT_SALT_ROUNDS),
                verify: async ({
                    hash: storedHash,
                    password
                }: {
                    hash: string;
                    password: string;
                }) => compare(password, storedHash)
            },
            // HOS-2184: fires only for the forgot-password reset (never for a
            // change-password while signed in). When the user has AI assistants
            // connected it records the reset so the web can OFFER, on the next
            // login, to disconnect them. Never throws and never disconnects.
            onPasswordReset: async ({ user }) => {
                await recordPasswordResetForAiConnections({ userId: user.id });
            },
            sendResetPassword: async ({ user, token }) => {
                // Fire-and-forget to prevent timing attacks (BA recommendation)
                void (async () => {
                    try {
                        const apiKey = env.HOSPEDA_EMAIL_API_KEY;
                        if (!apiKey) {
                            logger.warn(
                                { userId: user.id },
                                'HOSPEDA_EMAIL_API_KEY not set - skipping password reset email'
                            );
                            return;
                        }
                        const client = createEmailClient({ apiKey });
                        // The reset-password page is a SPA that consumes the token via
                        // ?token= and calls the BA reset endpoint from the React island.
                        // BA itself does not perform a redirect for reset, so we link
                        // straight to the web page.
                        const siteOrigin = env.HOSPEDA_SITE_URL.replace(/\/$/, '');
                        const resetUrl = `${siteOrigin}/es/auth/reset-password?token=${encodeURIComponent(token)}`;
                        const result = await sendAppEmail({
                            client,
                            to: user.email,
                            subject: RESET_PASSWORD_EMAIL_SUBJECT,
                            react: ResetPasswordTemplate({
                                name: user.name,
                                resetUrl
                            }),
                            attribution: buildTransactionalAttribution({
                                templateKey: AUTH_EMAIL_KEYS.resetPassword
                            }),
                            layout: buildAppEmailLayout({
                                templateKey: AUTH_EMAIL_KEYS.resetPassword
                            })
                        });
                        if (result.success) {
                            logger.info(
                                { userId: user.id },
                                'Password reset email dispatched to provider'
                            );
                        } else {
                            logger.warn(
                                { userId: user.id, error: result.error },
                                'Failed to send password reset email'
                            );
                        }
                    } catch (error) {
                        logger.warn(
                            {
                                userId: user.id,
                                error: error instanceof Error ? error.message : String(error)
                            },
                            'Failed to send password reset email'
                        );
                    }
                })();
            }
        },

        emailVerification: {
            sendVerificationEmail: async ({ user, url }) => {
                // Fire-and-forget to prevent timing attacks (BA recommendation)
                void (async () => {
                    try {
                        const apiKey = env.HOSPEDA_EMAIL_API_KEY;
                        if (!apiKey) {
                            // Dev/test convenience: when no mailer is configured
                            // there is no realistic way for the user to verify
                            // their email via UI. Auto-flip emailVerified=true
                            // so the rest of the flow (sign-in, profile guard,
                            // protected routes) stays exercisable locally.
                            // Production environments MUST set the env var and
                            // never reach this branch.
                            if (env.NODE_ENV !== 'production') {
                                const db = getDb();
                                await db
                                    .update(users)
                                    .set({ emailVerified: true })
                                    .where(eq(users.id, user.id));
                                logger.warn(
                                    { userId: user.id, env: env.NODE_ENV },
                                    'HOSPEDA_EMAIL_API_KEY not set - auto-verified user in non-prod env'
                                );
                                return;
                            }
                            logger.warn(
                                { userId: user.id },
                                'HOSPEDA_EMAIL_API_KEY not set - skipping verification email'
                            );
                            return;
                        }
                        const client = createEmailClient({ apiKey });
                        // Use Better Auth's native verify-email handler. It
                        // verifies the token server-side and 302s the user to
                        // the callbackURL — no SPA round-trip needed (avoids
                        // CORS and the lack of POST support on
                        // /api/auth/verify-email). Since
                        // `autoSignInAfterVerification` is on, that redirect
                        // carries a session cookie, so the callback can point
                        // straight at what the person was trying to reach.
                        //
                        // HOS-838: forward the callbackURL the client asked for
                        // instead of hard-coding the sign-in screen. Better Auth
                        // already validated it against `trustedOrigins`, and it
                        // is the only way the destination survives the hop out
                        // of the browser and into the inbox. The hard-coded
                        // value also pinned the locale to `es`, so anyone
                        // signing up on /en/ or /pt/ came back to Spanish.
                        const siteOrigin = env.HOSPEDA_SITE_URL.replace(/\/$/, '');
                        const verificationUrl = resolveVerificationUrl({ url, siteOrigin });
                        const result = await sendAppEmail({
                            client,
                            to: user.email,
                            subject: VERIFY_EMAIL_SUBJECT,
                            react: VerifyEmailTemplate({
                                name: user.name,
                                verificationUrl
                            }),
                            attribution: buildTransactionalAttribution({
                                templateKey: AUTH_EMAIL_KEYS.verifyEmail
                            }),
                            layout: buildAppEmailLayout({
                                templateKey: AUTH_EMAIL_KEYS.verifyEmail
                            })
                        });
                        if (result.success) {
                            logger.info(
                                { userId: user.id },
                                'Verification email dispatched to provider'
                            );
                        } else {
                            logger.warn(
                                { userId: user.id, error: result.error },
                                'Failed to send verification email'
                            );
                        }
                    } catch (error) {
                        logger.warn(
                            {
                                userId: user.id,
                                error: error instanceof Error ? error.message : String(error)
                            },
                            'Failed to send verification email'
                        );
                    }
                })();
            },
            sendOnSignUp: true,
            // Claim before Better Auth writes emailVerified, so a failure keeps the same link retryable.
            // An after hook would leave the address verified while the claim transaction rolled back.
            // The non-production no-key shortcut auto-verifies directly and intentionally bypasses hooks.
            beforeEmailVerification: async (user) => {
                await claimPartnerOnEmailVerification({ userId: user.id, email: user.email });
            },
            autoSignInAfterVerification: true
        },

        /**
         * OAuth social providers.
         *
         * Each provider is conditionally enabled based on env vars.
         * Callback URLs (auto-generated by Better Auth):
         *   - Google:   {HOSPEDA_API_URL}/api/auth/callback/google
         *   - Facebook: {HOSPEDA_API_URL}/api/auth/callback/facebook
         *
         * Required env vars per provider:
         *   - Google:   HOSPEDA_GOOGLE_CLIENT_ID, HOSPEDA_GOOGLE_CLIENT_SECRET
         *   - Facebook: HOSPEDA_FACEBOOK_CLIENT_ID, HOSPEDA_FACEBOOK_CLIENT_SECRET
         *
         * Console setup:
         *   - Google Cloud Console: APIs & Services > Credentials > OAuth 2.0 Client IDs
         *   - Facebook Developer Console: App Settings > Facebook Login > Settings
         */
        socialProviders: {
            ...(env.HOSPEDA_GOOGLE_CLIENT_ID &&
                (() => {
                    if (!env.HOSPEDA_GOOGLE_CLIENT_SECRET) {
                        throw new Error(
                            'HOSPEDA_GOOGLE_CLIENT_SECRET is required when HOSPEDA_GOOGLE_CLIENT_ID is set'
                        );
                    }
                    return {
                        google: {
                            clientId: env.HOSPEDA_GOOGLE_CLIENT_ID,
                            clientSecret: env.HOSPEDA_GOOGLE_CLIENT_SECRET
                        }
                    };
                })()),
            ...(env.HOSPEDA_FACEBOOK_CLIENT_ID &&
                (() => {
                    if (!env.HOSPEDA_FACEBOOK_CLIENT_SECRET) {
                        throw new Error(
                            'HOSPEDA_FACEBOOK_CLIENT_SECRET is required when HOSPEDA_FACEBOOK_CLIENT_ID is set'
                        );
                    }
                    return {
                        facebook: {
                            clientId: env.HOSPEDA_FACEBOOK_CLIENT_ID,
                            clientSecret: env.HOSPEDA_FACEBOOK_CLIENT_SECRET
                        }
                    };
                })())
        },

        /**
         * Account linking: if a user already exists with a given email and
         * the same email comes back through a different OAuth provider, link
         * the new provider to the existing user instead of rejecting with
         * `account_not_linked`. Both Google and Facebook verify the email
         * on their side before returning it, so trusting them here is safe.
         * Without this, the second provider attempt dead-ends with an error
         * and the user has to manually figure out which provider they used
         * the first time.
         */
        account: {
            accountLinking: {
                enabled: true,
                trustedProviders: ['google', 'facebook']
            }
        },

        plugins: [
            /**
             * Better Auth's admin plugin — kept, but NO LONGER the source of
             * truth for roles (HOS-296).
             *
             * **Why `users.role` exists again (HOS-1932).** The plugin declares a
             * `role` field on the `user` model and better-auth >= 1.7 validates
             * the Drizzle schema against every plugin-declared field at runtime;
             * with the column dropped (HOS-296) every auth request failed with
             * `Drizzle schema mismatch: Missing columns user.role`. The column is
             * back as a NULLABLE PLACEHOLDER, so `advanced.database.validateSchema`
             * stays at its default (ON) and a future drift is caught instead of
             * silenced. It is not a role store: see the `users.role` docblock in
             * `packages/db/src/schemas/user/user.dbschema.ts`.
             *
             * **The column stays NULL.** The plugin's `databaseHooks.user.create.before`
             * injects `{ role: defaultRole }` into EVERY insert, and
             * `databaseHooks.user.create.before` below strips it back out. Plugin
             * hooks are registered BEFORE the user's own (`runPluginInit` pushes
             * `source: 'user'` last) and `createWithHooks` merges each result in
             * order, so ours wins; `transformInput` then skips the `undefined`
             * value because the field carries no `defaultValue`.
             *
             * **Why that is safe.** `session.user.role` is therefore always
             * null/undefined, so the plugin's own `hasPermission()` falls back to
             * `defaultRole` → `noAdminRole` and every `/api/auth/admin/*`
             * endpoint returns 403. That is also the declared design (HOS-1352
             * V5): no plugin role grants any plugin action (`fullAdminRole` is
             * empty, and `impersonate` / `set-role` are gone), so even a
             * non-null value could not grant anything. `role` is `input: false`
             * in the plugin schema, so no public endpoint accepts it. See
             * `./auth-admin-access.ts`.
             *
             * **Why not remove the plugin instead.** It owns the ban gate:
             * its `databaseHooks.session.create.before` rejects a session for a
             * banned user (`users.banned`/`ban_expires`). Dropping the plugin
             * would silently disable that security control. That gate is the
             * only job the plugin keeps.
             *
             * **Authorization never reads this column.** "Is this user an admin"
             * is `PermissionEnum` resolved from `user_role`. A second source of
             * truth for it is the class of bug HOS-296 exists to remove, which
             * is why `test/lib/auth-schema-validation.guard.test.ts` also fails
             * on any `user.role` read in production code.
             *
             * The `roles` map below is retained because the plugin validates
             * `adminRoles` against its keys at construction time and throws
             * otherwise.
             */
            admin({
                // Default role for new sign-ups. Tourist (USER) is the safer
                // assumption because the public web is where the vast majority
                // of organic sign-ups happen, and permissions are gated by
                // `access.panelAdmin` (only HOST/ADMIN/SUPER_ADMIN have it).
                // Hosts who sign up from the admin form do NOT auto-promote
                // here — they go through the host-onboarding funnel on first
                // publish, which atomically flips them to HOST + grants admin
                // panel access.
                //
                // HOS-296: this value is now inert as far as persistence goes —
                // the injected `role` is stripped before the insert, and the
                // real baseline hat is granted by `grantRole(USER)` in the
                // `user.create.after` hook. It still drives the plugin's own
                // permission fallback, which is why it stays the least
                // privileged value.
                defaultRole: RoleEnum.USER,
                adminRoles: [RoleEnum.SUPER_ADMIN, RoleEnum.ADMIN],
                roles: adminPluginRoles
            }),
            /**
             * Expo plugin for React Native / Expo mobile client support (SPEC-243 T-003).
             *
             * What this adds (purely additive — no web/admin behavior changes):
             * 1. A `/expo-authorization-proxy` GET endpoint for OAuth deep-link redirect.
             * 2. An `onRequest` hook that runs on EVERY request but no-ops unless the
             *    request has no `origin` header (native apps do not send one) AND has an
             *    `expo-origin` header set by `expoClient`. Web/admin requests always carry
             *    a real `origin`, so the hook returns immediately for them (one header read,
             *    no mutation). For native requests it synthesises the missing `origin` from
             *    `expo-origin`; the synthesised origin is STILL validated against
             *    `trustedOrigins` downstream, so this is not a CSRF-bypass vector.
             * 3. In development, automatically adds `"exp://"` to trustedOrigins (for
             *    Expo Go's exp:// scheme). In production it adds nothing — the explicit
             *    `hospeda://` entry in `parseTrustedOrigins()` covers native OAuth callbacks.
             *
             * The plugin does NOT import any expo-* packages into the Node build.
             * Cookie and session behaviour for web and admin are completely unchanged.
             *
             * @see apps/mobile/docs/auth-spike.md — SPEC-243 T-003 auth spike doc
             */
            expo(),
            /**
             * HOS-2184: a sandbox (demo) session cannot change the account
             * through Better Auth even if the HTTP guard saw a guest (the auth
             * middleware swallows a `getSession` failure). See
             * `./auth-sandbox-guard.ts`.
             */
            createSandboxAccountAuthGuard({ readSandboxFlag: readSandboxAccountFlag }),
            /**
             * HOS-2184: `jwt`, `oauthProvider` and `cimd`, only when
             * HOSPEDA_MCP_ENABLED is on. See `./auth-mcp-oauth.ts`.
             */
            ...mcpOAuth.plugins
        ],

        advanced: {
            database: {
                generateId: () => crypto.randomUUID()
            },
            /** Explicitly enable CSRF protection (origin header + Fetch Metadata checks) */
            disableCSRFCheck: false,
            /** Explicitly enable origin validation for redirects */
            disableOriginCheck: false,
            useSecureCookies: env.NODE_ENV === 'production',
            /**
             * Per-deployment cookie NAME (HOS-955). Staging and production both
             * scope the cookie to the apex below, so without distinct names a
             * sign-in on one environment overwrote the other's session. Staging
             * (`HOSPEDA_DEPLOY_ENV=preview`) gets its own prefix; production and
             * dev keep Better Auth's default. The web app reads the same name via
             * `getAuthSessionCookieNames` — both sides resolve it from @repo/config.
             */
            cookiePrefix: resolveAuthCookiePrefix({ deployEnv: env.HOSPEDA_DEPLOY_ENV }),
            /**
             * SSO across subdomains (web, admin, api). In production the cookie is
             * scoped to the apex `hospeda.com.ar` so a session minted on
             * `hospeda.com.ar` is also valid on `admin.hospeda.com.ar` and
             * `api.hospeda.com.ar`. In dev `domain` defaults to undefined
             * (per-host cookies) unless HOSPEDA_DEV_COOKIE_DOMAIN is set —
             * the `*.hospeda.local` recipe in docs/guides/auth-local-dev.md
             * (SPEC-182 T-018). Production deliberately ignores the dev var;
             * see resolveCookieDomain.
             */
            crossSubDomainCookies: {
                enabled: true,
                domain: resolveCookieDomain({
                    nodeEnv: env.NODE_ENV,
                    devCookieDomain: env.HOSPEDA_DEV_COOKIE_DOMAIN
                })
            }
        },

        databaseHooks: {
            session: {
                create: {
                    /**
                     * Enforces the per-user concurrent session limit (FIFO eviction).
                     *
                     * Before a new session row is written to the database, counts how
                     * many active sessions the user already has. If the count is at or
                     * above `MAX_SESSIONS_PER_USER`, the oldest session (by `createdAt`
                     * ascending) is deleted so the new one can take its place.
                     *
                     * This hook never blocks session creation. It only evicts the
                     * oldest session when the limit is exceeded, providing a seamless
                     * experience across multiple devices while bounding session growth.
                     *
                     * @param session - The session about to be created
                     */
                    before: async (session, context) => {
                        const db = getDb();
                        const userId = session.userId;

                        // H-163: refuse a deleted account BEFORE anything else.
                        //
                        // Deleting an account writes `users.deleted_at` and
                        // leaves the `account` row — password included —
                        // untouched, so the credential keeps verifying. Measured
                        // in production: an account deleted at 00:24 signed in
                        // successfully at 00:37 and got a fresh seven-day
                        // session.
                        //
                        // This is the same hook, and the same APIError, Better
                        // Auth's own `admin` plugin uses to refuse banned users.
                        // It sits here rather than in the email/password handler
                        // because every credential type — OAuth included — has
                        // to create a session, so one check covers them all.
                        //
                        // It also runs BEFORE the eviction below on purpose: a
                        // refused sign-in must not cost a live session its slot.
                        if (await isUserSoftDeleted({ userId })) {
                            logger.warn(
                                { userId },
                                'Refused session creation for a deleted account'
                            );
                            throw new APIError('FORBIDDEN', {
                                message: 'This account has been deleted.',
                                code: 'ACCOUNT_DELETED'
                            });
                        }

                        // Fetch all existing sessions for this user, oldest first
                        const existingSessions = await db
                            .select({ id: sessions.id, createdAt: sessions.createdAt })
                            .from(sessions)
                            .where(eq(sessions.userId, userId))
                            .orderBy(asc(sessions.createdAt));

                        if (existingSessions.length >= MAX_SESSIONS_PER_USER) {
                            // Delete the oldest session to make room (FIFO)
                            const oldest = existingSessions[0];
                            if (oldest) {
                                await db.delete(sessions).where(eq(sessions.id, oldest.id));

                                logger.info(
                                    {
                                        userId,
                                        evictedSessionId: oldest.id,
                                        sessionCount: existingSessions.length,
                                        limit: MAX_SESSIONS_PER_USER
                                    },
                                    'Oldest session evicted to enforce per-user session limit'
                                );
                            }
                        }

                        // Allow session creation to proceed
                        return {
                            data: {
                                ...session,
                                authMethod: resolveSessionAuthMethod({
                                    path: context?.path,
                                    providerId: context?.params?.providerId ?? context?.params?.id
                                })
                            }
                        };
                    },
                    after: async (session, context) => {
                        try {
                            const visitor = resolveSignInVisitor({ session, context });
                            const db = getDb();
                            const rows = await db
                                .select({ role: userRole.role })
                                .from(userRole)
                                .where(eq(userRole.userId, session.userId));

                            const roles = rows.map((row) => row.role);
                            const effectiveRoles = roles.length > 0 ? roles : [RoleEnum.USER];

                            captureServerAnalyticsEvent({
                                distinctId: session.userId,
                                name: AnalyticsEvents.signInCompleted,
                                properties: {
                                    role:
                                        effectiveRoles.length === 1 ? effectiveRoles[0] : undefined,
                                    user_type: resolveAnalyticsUserType(effectiveRoles)
                                },
                                ...(visitor ? { visitor } : {})
                            });
                        } catch (error) {
                            logger.warn(
                                {
                                    userId: session.userId,
                                    error: error instanceof Error ? error.message : String(error)
                                },
                                'Failed to capture sign_in_completed (non-blocking)'
                            );
                        }
                    }
                }
            },
            user: {
                create: {
                    before: async (user) => {
                        // Generate a unique slug from the user's display name or email
                        const baseName = (user.name || user.email?.split('@')[0] || 'user')
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, '-')
                            .replace(/^-+|-+$/g, '');
                        const slug = `${baseName}-${crypto.randomUUID().slice(0, 8)}`;

                        // HOS-296: no real role here. This hook mutates the
                        // PRE-insert payload, so it has no `user.id` yet and
                        // cannot write a `user_role` row. The baseline USER hat
                        // is granted from the `after` hook below, which does
                        // have the real id.
                        //
                        // The explicit `role: undefined` is LOAD-BEARING: the
                        // admin plugin injects `{ role: defaultRole }` into every
                        // user insert from its own `create.before` hook. Since
                        // HOS-1932 the `users.role` column exists again, but only
                        // to satisfy better-auth's schema validation; letting the
                        // injected value through would store a "role" that looks
                        // authoritative and can drift from `user_role`. User hooks
                        // run after plugin hooks and their result is spread on
                        // top, so `undefined` wins and `transformInput` drops it
                        // (the field declares no `defaultValue`), keeping the
                        // column NULL. See the `admin()` plugin block above.
                        return {
                            data: {
                                ...user,
                                role: undefined,
                                slug,
                                settings: DEFAULT_USER_SETTINGS,
                                visibility: 'PUBLIC',
                                lifecycleState: 'ACTIVE'
                            }
                        };
                    },
                    after: async (user, context) => {
                        logger.info(
                            { userId: user.id, email: user.email },
                            'New user created via Better Auth'
                        );

                        // HOS-296: grant the baseline USER hat. This is the
                        // first thing the hook does and the ONE step here that
                        // is deliberately NOT swallowed, unlike every
                        // non-blocking side effect below it.
                        //
                        // An account with zero hats resolves to zero permissions
                        // — it can sign in and then do nothing, with no error
                        // anywhere but a log line. It also makes `revokeRole`'s
                        // "never strand an account with zero roles" guard (AC-5)
                        // vacuous, because the invariant it protects was never
                        // established. A failed signup the user can see beats a
                        // successful signup that produced an unusable account.
                        //
                        // The grant COMPENSATES on failure by deleting the
                        // just-committed `users` row — this hook runs after the
                        // insert, so throwing alone would leave the email taken
                        // on an unusable account. See
                        // `lib/auth-signup-baseline-role.ts`, which owns that
                        // logic (and its tests) because hooks declared inside
                        // this `betterAuth()` call cannot be imported.
                        //
                        // Self-serve users are granted HOST later, when they
                        // create or resume the host-onboarding draft; the owner
                        // trial still starts on first publish. Granting HOST
                        // here would skip the onboarding funnel state transition.
                        await grantBaselineUserRole({ userId: user.id, email: user.email });

                        // Product analytics: signup_completed (Umami). Fired
                        // server-side so it covers BOTH email and OAuth signups
                        // uniformly (the OAuth flow is a full redirect that
                        // unmounts the web form) and exactly once per new user.
                        // Non-blocking — see captureSignupCompleted.
                        captureSignupCompleted({ userId: user.id, context });

                        // Anonymous conversation linking (non-blocking)
                        // Links all verified anonymous conversations where anonymousEmail matches
                        // the newly registered user's email, setting userId on each unlinked row.
                        try {
                            const db = getDb();
                            const pendingConversations = await db
                                .select({ id: conversations.id })
                                .from(conversations)
                                .where(
                                    and(
                                        eq(conversations.anonymousEmail, user.email),
                                        eq(conversations.anonymousEmailVerified, true),
                                        isNull(conversations.userId),
                                        isNull(conversations.deletedAt)
                                    )
                                );

                            for (const conv of pendingConversations) {
                                // Race guard: only update when userId is still null
                                await db
                                    .update(conversations)
                                    .set({ userId: user.id })
                                    .where(
                                        and(
                                            eq(conversations.id, conv.id),
                                            isNull(conversations.userId)
                                        )
                                    );
                            }

                            if (pendingConversations.length > 0) {
                                logger.info(
                                    {
                                        userId: user.id,
                                        linkedCount: pendingConversations.length
                                    },
                                    'Linked anonymous conversations to new user'
                                );
                            }
                        } catch (err) {
                            // Registration MUST NOT fail because of this. Log and continue.
                            logger.error(
                                {
                                    err,
                                    userId: user.id
                                },
                                'Failed to link anonymous conversations on user registration'
                            );
                        }

                        // Anonymous newsletter linking (non-blocking).
                        // Attaches every anonymous `newsletter_subscribers` row whose
                        // `email` matches the new user's email — and, when the
                        // account email is verified at signup time (typical for
                        // OAuth providers), promotes any pending row to active
                        // with a transactional welcome email. Mirrors the
                        // anonymous-conversations link above; same constraint
                        // applies: registration MUST NOT fail because of this.
                        //
                        // The newsletter service singleton may throw on access
                        // when HOSPEDA_NEWSLETTER_HMAC_SECRET is unset (e.g. local
                        // dev without a mailer config). We swallow that path so
                        // the registration finishes cleanly — the eventually-set
                        // secret will let the user trigger the link via a
                        // subsequent subscribe / resend.
                        try {
                            const { getDefaultNewsletterService } = await import(
                                '../routes/newsletter/protected/_singletons'
                            );
                            const newsletterSvc = getDefaultNewsletterService();
                            const result = await newsletterSvc.linkAnonymousSubscribersToUser({
                                userId: user.id,
                                email: user.email,
                                accountEmailVerified: user.emailVerified === true
                            });
                            if (result.error) {
                                logger.warn(
                                    {
                                        userId: user.id,
                                        code: result.error.code,
                                        reason: (result.error as { reason?: string }).reason
                                    },
                                    'linkAnonymousSubscribersToUser returned an error result'
                                );
                            } else if (
                                result.data &&
                                (result.data.linkedCount > 0 ||
                                    result.data.promotedToActiveCount > 0)
                            ) {
                                logger.info(
                                    {
                                        userId: user.id,
                                        linkedCount: result.data.linkedCount,
                                        promotedToActiveCount: result.data.promotedToActiveCount
                                    },
                                    'Linked anonymous newsletter subscribers to new user'
                                );
                            }
                        } catch (err) {
                            logger.error(
                                {
                                    err,
                                    userId: user.id
                                },
                                'Failed to link anonymous newsletter subscribers on user registration'
                            );
                        }
                    }
                }
            }
        },

        /**
         * Trusted origins: web + admin from env (via parseTrustedOrigins()) plus
         * the Expo deep-link scheme for the mobile app (SPEC-243 T-003).
         *
         * `hospeda://` is the URI scheme registered in `apps/mobile/app.json`
         * (`expo.scheme = "hospeda"`). Better Auth must trust it so OAuth callbacks
         * and magic-link redirects can deep-link back into the native app without
         * being rejected by the origin check. The `expo()` plugin above also
         * auto-adds `exp://` in development (Expo Go).
         *
         * NOTE: Better Auth matches non-http(s) origins by PREFIX (`startsWith`), so
         * `hospeda://` trusts any `hospeda://...` deep link. http(s) origins (web/admin)
         * are matched by EXACT origin, so this entry cannot widen their trust.
         */
        trustedOrigins: [...parseTrustedOrigins(), 'hospeda://']
    });
}

/**
 * Module-level adapter that wires the runtime `env` + `logger` to the
 * pure {@link parseTrustedOriginsFromConfig} parser. The actual auth
 * config call site uses this; tests target the pure function from
 * `./auth-trusted-origins` directly.
 *
 * @see SPEC-103 T-055
 */
function parseTrustedOrigins(): string[] {
    return parseTrustedOriginsFromConfig({
        siteUrl: env.HOSPEDA_SITE_URL,
        adminUrl: env.HOSPEDA_ADMIN_URL,
        extraOrigins: env.HOSPEDA_EXTRA_TRUSTED_ORIGINS,
        nodeEnv: env.NODE_ENV,
        onWarn: ({ value, reason }) => {
            logger.warn({ value, reason }, 'Ignoring HOSPEDA_EXTRA_TRUSTED_ORIGINS entry');
        }
    });
}

/**
 * Reset the auth instance.
 * Useful for testing to ensure a fresh auth instance per test.
 */
export function resetAuth(): void {
    authInstance = null;
}

/** Type for the Better Auth instance */
export type Auth = ReturnType<typeof getAuth>;
