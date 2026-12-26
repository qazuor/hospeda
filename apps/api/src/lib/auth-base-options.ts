/**
 * @file auth-base-options.ts
 * @description Better Auth options shared by every surface (HOS-2766).
 *
 * The web and the admin keep independent sessions: each surface has its own
 * Better Auth instance. What is identical between them (database, user model,
 * session shape, password hashing, cookie settings, hooks, trusted origins)
 * lives here, so the instances differ only in what they pass in
 * ({@link BaseAuthOptionsInput}) and what they add on top (plugins, social
 * providers, mail senders).
 *
 * The return value is deliberately NOT annotated: `betterAuth()` infers the
 * user and session `additionalFields` from the literal, and Better Auth 1.6+
 * makes `Auth` invariant over its options, so widening the type here would
 * break `AuthInstance` (R-5). `satisfies` checks the shape without widening it.
 */

import type { AuthSurface } from '@repo/config';
import { accounts, getDb, sessions, users, verifications } from '@repo/db';
import {
    createEmailClient,
    RESET_PASSWORD_EMAIL_SUBJECT,
    ResetPasswordTemplate
} from '@repo/email';
import { createLogger } from '@repo/logger';
import { compare, hash } from 'bcryptjs';
import type { BetterAuthOptions } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import {
    AUTH_EMAIL_KEYS,
    buildAppEmailLayout,
    buildTransactionalAttribution
} from '../utils/email-attribution';
import { sendAppEmail } from '../utils/email-sender';
import { env } from '../utils/env';
import { resolveCookieDomain } from './auth-cookie-domain';
import { logAuthEmailOutcome } from './auth-email-log';
import { recordPasswordResetForAiConnections } from './auth-password-reset-ai-review';
import { createSessionCreateBefore, sessionCreateAfter } from './auth-session-hooks';
import { parseTrustedOriginsFromConfig } from './auth-trusted-origins';
import { accountCreateBefore, sendClaimLinkInstead } from './auth-unclaimed-guard';
import { userCreateAfter, userCreateBefore } from './auth-user-hooks';
import { buildResetPasswordEmailUrl } from './reset-password-callback';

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
 * Input for {@link buildBaseAuthOptions}. RO-RO.
 */
export interface BaseAuthOptionsInput {
    /** The app this instance serves. */
    readonly surface: AuthSurface;
    /** Signing secret of this instance (each surface has its own). */
    readonly secret: string;
    /** Mount path of this instance, e.g. `WEB_AUTH_BASE_PATH`. */
    readonly basePath: string;
    /** Per-surface prefix from `resolveAuthCookiePrefix({ deployEnv, surface })`. */
    readonly cookiePrefix: string;
    /** True only for web: password-reset mail and its AI-connection hook. */
    readonly accountLifecycle: boolean;
    /**
     * Extra Drizzle tables the instance's plugins need (the MCP OAuth tables
     * on web). Merged after the four core tables.
     */
    readonly extraAdapterSchema?: Readonly<Record<string, unknown>>;
    /**
     * Replaces the default trusted origins (web + admin from env + extras +
     * the Expo scheme) verbatim. The admin instance passes the admin origin
     * alone (HOS-2766 I-2).
     */
    readonly trustedOrigins?: readonly string[];
}

/**
 * Builds the options common to every surface.
 *
 * @param input - {@link BaseAuthOptionsInput}
 * @returns A literal (un-annotated on purpose, see the file header) to spread
 *   into `betterAuth({ ... })`.
 */
export function buildBaseAuthOptions(input: BaseAuthOptionsInput) {
    return {
        secret: input.secret,
        baseURL: env.HOSPEDA_API_URL,
        basePath: input.basePath,

        database: drizzleAdapter(getDb(), {
            provider: 'pg',
            schema: {
                user: users,
                session: sessions,
                account: accounts,
                verification: verifications,
                // HOS-2184: the jwt() + oauthProvider() tables, only when those
                // plugins are registered (flag off → the four core tables only).
                ...input.extraAdapterSchema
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
                newsletterSignupConsent: {
                    type: 'json',
                    required: false,
                    input: false,
                    returned: false
                },
                slug: {
                    type: 'string',
                    required: false,
                    input: false
                },
                settings: {
                    type: 'string',
                    required: false,
                    input: false
                },
                visibility: {
                    type: 'string',
                    required: false,
                    input: false
                },
                lifecycleState: {
                    type: 'string',
                    required: false,
                    input: false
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
                    required: false,
                    input: false
                }
            }
        },

        session: {
            additionalFields: {
                authMethod: { type: 'string', required: false, input: false },
                /**
                 * HOS-2766: which app minted the session. `input: false` keeps a
                 * client from sending it; `createSessionCreateBefore` writes the
                 * real value, and the admin surface guard reads it back.
                 */
                surface: { type: 'string', required: false, input: false, defaultValue: 'web' }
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
            // Password-reset mail and its AI-connection hook exist only where
            // the account lifecycle does (web).
            ...(input.accountLifecycle
                ? {
                      revokeSessionsOnPasswordReset: true,
                      // HOS-2184: fires only for the forgot-password reset (never for a
                      // change-password while signed in). When the user has AI assistants
                      // connected it records the reset so the web can OFFER, on the next
                      // login, to disconnect them. Never throws and never disconnects.
                      onPasswordReset: async ({
                          user
                      }: {
                          readonly user: { readonly id: string };
                      }) => {
                          await recordPasswordResetForAiConnections({ userId: user.id });
                      },
                      // HOS-354: signing up with the email of an account nobody claimed yet
                      // sends its claim link. For any other account nothing changes.
                      onExistingUserSignUp: async ({
                          user
                      }: {
                          readonly user: { readonly id: string };
                      }) => {
                          void sendClaimLinkInstead({ userId: user.id }).catch((error: unknown) =>
                              logger.warn(
                                  {
                                      userId: user.id,
                                      error: error instanceof Error ? error.message : String(error)
                                  },
                                  'Failed to send the claim link'
                              )
                          );
                      },
                      sendResetPassword: async ({
                          user,
                          token,
                          url
                      }: {
                          readonly user: {
                              readonly id: string;
                              readonly email: string;
                              readonly name: string;
                          };
                          readonly token: string;
                          /** `${baseURL}/reset-password/${token}?callbackURL=${redirectTo}` */
                          readonly url: string;
                      }) => {
                          // Fire-and-forget to prevent timing attacks (BA recommendation)
                          void (async () => {
                              try {
                                  if (await sendClaimLinkInstead({ userId: user.id })) return;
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
                                  // straight to the web page. HOS-2766: a `callbackUrl` nested in
                                  // BA's `url` (reset asked from the admin login) rides along when
                                  // its origin is exactly the admin's or the site's.
                                  const resetUrl = buildResetPasswordEmailUrl({
                                      token,
                                      baResetUrl: url,
                                      siteUrl: env.HOSPEDA_SITE_URL,
                                      adminUrl: env.HOSPEDA_ADMIN_URL
                                  });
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
                                  logAuthEmailOutcome({
                                      logger,
                                      result,
                                      userId: user.id,
                                      email: user.email,
                                      label: 'Password reset'
                                  });
                              } catch (error) {
                                  logger.warn(
                                      {
                                          userId: user.id,
                                          error:
                                              error instanceof Error ? error.message : String(error)
                                      },
                                      'Failed to send password reset email'
                                  );
                              }
                          })();
                      }
                  }
                : {})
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
            cookiePrefix: input.cookiePrefix,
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
                    before: createSessionCreateBefore({ surface: input.surface }),
                    after: sessionCreateAfter
                }
            },
            account: { create: { before: accountCreateBefore } },
            user: {
                create: {
                    before: userCreateBefore,
                    after: userCreateAfter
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
         *
         * The admin instance overrides the whole list with the admin origin only
         * (`input.trustedOrigins`, HOS-2766 I-2).
         */
        trustedOrigins: input.trustedOrigins
            ? [...input.trustedOrigins]
            : [...parseTrustedOrigins(), 'hospeda://']
    } satisfies BetterAuthOptions;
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
