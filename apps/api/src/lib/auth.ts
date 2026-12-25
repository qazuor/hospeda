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
import { resolveAuthCookiePrefix, WEB_AUTH_BASE_PATH } from '@repo/config';
import { eq, getDb, users } from '@repo/db';
import { createEmailClient, VERIFY_EMAIL_SUBJECT, VerifyEmailTemplate } from '@repo/email';
import { createLogger } from '@repo/logger';
import { RoleEnum } from '@repo/schemas';
import { betterAuth } from 'better-auth';
import { admin } from 'better-auth/plugins';
import { claimPartnerOnEmailVerification } from '../services/partner-application/partner-claim.service';
import {
    AUTH_EMAIL_KEYS,
    buildAppEmailLayout,
    buildTransactionalAttribution
} from '../utils/email-attribution';
import { sendAppEmail } from '../utils/email-sender';
import { env } from '../utils/env';
import { createActAsPlugin } from './auth-act-as-plugin';
import { adminPluginRoles } from './auth-admin-access';
import { buildBaseAuthOptions } from './auth-base-options';
import { logAuthEmailOutcome } from './auth-email-log';
import { buildMcpOAuthConfig } from './auth-mcp-oauth';
import { getMcpOAuthAdapterSchema } from './auth-mcp-oauth-schema';
import { syncSignupNewsletter } from './auth-newsletter';
import { createSandboxAccountAuthGuard } from './auth-sandbox-guard';
import { sendClaimLinkInstead } from './auth-unclaimed-guard';
import { noteVerifiedOAuthEmail } from './auth-unclaimed-oauth';
import { readSandboxAccountFlag } from './sandbox-account';
import { resolveVerificationUrl } from './verification-callback';

const logger = createLogger('auth');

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
        ...buildBaseAuthOptions({
            surface: 'web',
            secret,
            basePath: WEB_AUTH_BASE_PATH,
            cookiePrefix: resolveAuthCookiePrefix({
                deployEnv: env.HOSPEDA_DEPLOY_ENV,
                surface: 'web'
            }),
            accountLifecycle: true,
            extraAdapterSchema: mcpOAuth.enabled ? getMcpOAuthAdapterSchema() : {}
        }),
        ...(mcpOAuth.enabled ? { disabledPaths: [...mcpOAuth.disabledPaths] } : {}),

        emailVerification: {
            afterEmailVerification: async (user) => {
                await syncSignupNewsletter({ user });
            },
            sendVerificationEmail: async ({ user, url }) => {
                // Fire-and-forget to prevent timing attacks (BA recommendation)
                void (async () => {
                    try {
                        if (await sendClaimLinkInstead({ userId: user.id })) return;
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
                        logAuthEmailOutcome({
                            logger,
                            result,
                            userId: user.id,
                            email: user.email,
                            label: 'Verification'
                        });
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
                            clientSecret: env.HOSPEDA_GOOGLE_CLIENT_SECRET,
                            // HOS-3237: it maps nothing, it only notes the verified email so a
                            // refused sign-in can send the claim link of an unclaimed account.
                            // Facebook is left out: its profile never says the email is verified.
                            mapProfileToUser: (profile) => {
                                noteVerifiedOAuthEmail({
                                    email: profile.email,
                                    emailVerified: profile.email_verified
                                });
                                return {};
                            }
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
             * is why the `auth-schema-validation` rule of `scripts/check-api-static-guards.ts` also fails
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
            createSandboxAccountAuthGuard({
                readSandboxFlag: readSandboxAccountFlag,
                basePath: WEB_AUTH_BASE_PATH
            }),
            /** HOS-354: an operator's session inside a customer's account. */
            createActAsPlugin(),
            /**
             * HOS-2184: `jwt`, `oauthProvider` and `cimd`, only when
             * HOSPEDA_MCP_ENABLED is on. See `./auth-mcp-oauth.ts`.
             */
            ...mcpOAuth.plugins
        ]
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
