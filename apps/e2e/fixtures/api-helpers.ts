import { randomBytes } from 'node:crypto';
import { ADMIN_AUTH_BASE_PATH } from '@repo/config';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { execSQL, getDbPool } from './db-helpers.ts';
import { ensureListingOwnerTrial } from './listing-owner-trial.ts';

/**
 * API helpers for E2E tests (SPEC-092 T-031).
 *
 * These helpers create test fixtures by hitting the REAL API endpoints
 * (signup, host-onboarding, accommodation create, etc.) so the full
 * stack — middleware, validation, service-core, DB — runs end to end.
 *
 * Some helpers fall back to direct SQL when the equivalent API endpoint
 * either doesn't exist (e.g. promote a USER to SUPER_ADMIN) or would
 * require complex multi-step setup that the test isn't validating
 * (e.g. seeding billing rows for HOST-03's expired-trial scenario).
 *
 * Every helper returns typed objects with the IDs callers need to drive
 * Playwright contexts. Cleanup is the test's responsibility — use
 * cleanupTestUsers from support/test-cleanup.ts in afterEach.
 */

// Ports match apps/e2e/.env.e2e (SSOT). Override via HOSPEDA_E2E_API_URL / HOSPEDA_E2E_WEB_URL.
const DEFAULT_API_BASE_URL = process.env.HOSPEDA_E2E_API_URL ?? 'http://localhost:18001';
const DEFAULT_WEB_BASE_URL = process.env.HOSPEDA_E2E_WEB_URL ?? 'http://localhost:18321';
const DEFAULT_ADMIN_BASE_URL = process.env.HOSPEDA_E2E_ADMIN_URL ?? 'http://localhost:18000';

export type UserRole = 'USER' | 'HOST' | 'EDITOR' | 'ADMIN' | 'SUPER_ADMIN';

export interface CreatedUser {
    readonly id: string;
    readonly email: string;
    readonly password: string;
    /**
     * The hats the account holds after the fixture ran (HOS-296).
     *
     * Was a single `role: UserRole` mirroring the `users.role` scalar; that
     * column no longer exists, so a scalar here would be a mirror of nothing.
     * Signup always grants the baseline `USER`, so this is `['USER']` for a
     * plain user and `['USER', <requested>]` when `createUser` was asked for a
     * privileged hat.
     */
    readonly roles: readonly UserRole[];
    /**
     * Better Auth session cookie value to attach to subsequent requests.
     *
     * Always carries the WEB session (`/api/auth`). Since HOS-2766 the admin
     * panel has its own Better Auth instance, and `/api/v1/admin/*` only reads
     * the ADMIN session. So when {@link createUser} grants a staff hat
     * (`EDITOR`, `ADMIN`, `SUPER_ADMIN`) it also signs in on the admin surface
     * and appends that session's cookies here: one header then authenticates
     * the account on both surfaces, because the two prefixes never collide.
     * A plain or HOST account carries only the web session.
     */
    readonly sessionCookie: string;
}

export interface CreatedAccommodation {
    readonly id: string;
    readonly slug: string;
    readonly ownerId: string;
    readonly destinationId: string;
}

export interface ApiHelperConfig {
    readonly apiBaseUrl?: string;
    readonly webBaseUrl?: string;
    /** Admin panel origin, sent as `Origin` on admin-surface sign-ins. */
    readonly adminBaseUrl?: string;
}

function resolveBaseUrls(config?: ApiHelperConfig): {
    readonly apiBaseUrl: string;
    readonly webBaseUrl: string;
    readonly adminBaseUrl: string;
} {
    return {
        apiBaseUrl: config?.apiBaseUrl ?? DEFAULT_API_BASE_URL,
        webBaseUrl: config?.webBaseUrl ?? DEFAULT_WEB_BASE_URL,
        adminBaseUrl: config?.adminBaseUrl ?? DEFAULT_ADMIN_BASE_URL
    };
}

/**
 * Staff hats whose fixture accounts also get an admin-surface session from
 * {@link createUser} (HOS-2766). They are the hats the suite drives the admin
 * panel and the `/api/v1/admin/*` tier with.
 */
const ADMIN_SURFACE_ROLES: readonly UserRole[] = ['EDITOR', 'ADMIN', 'SUPER_ADMIN'];

/**
 * Generate a short random hex token. Uses node:crypto (not Math.random) so the
 * test passwords/emails it feeds into the real auth stack are not flagged by
 * CodeQL's `js/insecure-randomness` as cryptographically weak.
 */
function randomToken(byteLength = 8): string {
    return randomBytes(byteLength).toString('hex');
}

function randomEmail(): string {
    const suffix = `${Date.now()}-${randomToken(6)}`;
    return `e2e-${suffix}@hospeda-test.local`;
}

function randomPassword(): string {
    return `Test-${Date.now().toString(36)}-${randomToken(4)}-Aa1!`;
}

interface SignupResponse {
    user?: { id: string; email: string };
    token?: string;
}

/**
 * Signs up a new user via the public Better Auth endpoint and returns the
 * created user with an active session cookie.
 *
 * Flow:
 * 1. POST `/api/auth/sign-up/email` to create the user account.
 * 2. Force-verify the email via SQL so the sign-in step does not block on
 *    the email-verification gate (Better Auth has requireEmailVerification=true).
 * 3. POST `/api/auth/sign-in/email` to mint a real session cookie.
 *
 * Better Auth enforces CSRF protection via the `Origin` header on all
 * state-changing auth endpoints. Direct `fetch()` calls (not from a real
 * browser) do not send Origin automatically, so we must add it explicitly.
 * The value must match a configured trustedOrigin — HOSPEDA_SITE_URL
 * (`http://localhost:18321`) is always in the list for local E2E dev.
 *
 * Note: `createUser()` callers that pass `verifyEmail: false` can safely
 * skip the SQL force-verify step that happens inside this function —
 * `forceVerifyEmail` used in those callers is idempotent.
 */
export async function signupUser(
    options: {
        readonly email?: string;
        readonly password?: string;
        readonly name?: string;
    } = {},
    config?: ApiHelperConfig
): Promise<CreatedUser> {
    const { apiBaseUrl, webBaseUrl } = resolveBaseUrls(config);
    const email = options.email ?? randomEmail();
    const password = options.password ?? randomPassword();
    const name = options.name ?? 'E2E Test User';

    // Common headers required by Better Auth CSRF guard on state-changing
    // auth endpoints. Direct fetch() calls never send Origin automatically.
    const authHeaders = {
        'content-type': 'application/json',
        Origin: webBaseUrl
    } as const;

    // ── 1. Sign up ──────────────────────────────────────────────────────────
    const signupResponse = await fetch(`${apiBaseUrl}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ email, password, name })
    });
    if (!signupResponse.ok) {
        throw new Error(
            `signupUser: sign-up failed ${signupResponse.status} ${signupResponse.statusText} — ${await signupResponse.text()}`
        );
    }
    const signupData = (await signupResponse.json()) as SignupResponse;
    const userId = signupData.user?.id;
    if (!userId) {
        throw new Error('signupUser: sign-up response missing user id');
    }

    // ── 2. Force-verify email via SQL ────────────────────────────────────────
    // Better Auth has requireEmailVerification=true. Even in non-prod where
    // the API auto-verifies the email asynchronously (fire-and-forget), the
    // verification DB write races with the sign-in call below. Forcing it
    // synchronously here eliminates the race and makes tests deterministic.
    // The users table has `email_verified` (boolean) only — no _at column.
    await execSQL('UPDATE users SET email_verified = true WHERE id = $1', [userId]);

    // ── 3. Sign in to get a real session cookie ──────────────────────────────
    const signinResponse = await fetch(`${apiBaseUrl}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ email, password })
    });
    if (!signinResponse.ok) {
        throw new Error(
            `signupUser: sign-in failed ${signinResponse.status} ${signinResponse.statusText} — ${await signinResponse.text()}`
        );
    }
    const sessionCookie = extractSessionCookie(signinResponse.headers.get('set-cookie'));
    if (!sessionCookie) {
        throw new Error('signupUser: sign-in response missing session cookie');
    }

    return {
        id: userId,
        email,
        password,
        // Better Auth's after-create hook grants the baseline USER hat
        // (apps/api/src/lib/auth.ts — HOS-296), and it is the ONE step there
        // that is not swallowed, so a successful signup always holds it.
        roles: ['USER'],
        sessionCookie
    };
}

/**
 * Force-verifies a user's email by setting `emailVerifiedAt = now()` via SQL.
 * Avoids the need to poll Mailpit for tests that don't validate the email
 * delivery flow itself.
 */
export async function forceVerifyEmail(userId: string): Promise<void> {
    // The users table has `email_verified` (boolean) only — no _at column.
    await execSQL('UPDATE users SET email_verified = true WHERE id = $1', [userId]);
}

/**
 * Marks a freshly-created user as having completed onboarding, so the web app
 * lets them reach `/mi-cuenta/*` instead of bouncing them to the profile form.
 *
 * SPEC-113 added a middleware guard that redirects any signed-in user with
 * `profile_completed = false` to `/{locale}/mi-cuenta/completar-perfil/`.
 * `signupUser` leaves the column false, so every UI spec that navigates into the
 * account area lands on the completion form instead of the page under test — the
 * elements it looks for are legitimately absent, and the failure reads as a
 * missing feature rather than a redirect. Call this for any spec that drives the
 * account UI; API-only specs do not need it (the guard is web middleware).
 *
 * This is the E2E counterpart of `pnpm db:seed:ready-user` (SPEC-264), which
 * exists so seeded dev accounts skip the same friction.
 *
 * @param options.userId - The user to mark as onboarded.
 */
export async function markProfileCompleted(options: { readonly userId: string }): Promise<void> {
    await execSQL('UPDATE users SET profile_completed = true WHERE id = $1', [options.userId]);
}

/**
 * Seen-version written by {@link markAdminToursSeen}. Deliberately far above
 * any real tour config version, so bumping a tour cannot silently re-arm the
 * welcome redirect across the suite.
 */
const ADMIN_TOUR_SEEN_VERSION = 9999;

/**
 * Marks every admin onboarding tour as already seen for a user.
 *
 * ## Why a test that never mentions tours needs this (HOS-1267)
 *
 * The admin panel auto-offers its welcome tour on first visit, and D13 of
 * SPEC-174 says an eligible welcome tour offered from a NON-dashboard route
 * redirects to the dashboard FIRST (`decideAutoTrigger` returns
 * `{ kind: 'welcome-redirect' }`, which `TourAutoTrigger` turns into
 * `navigate({ to: '/pendientes' })`). An account created mid-test has seen
 * nothing, so any deep admin URL it opens bounces to `/pendientes` — whatever
 * its permissions are.
 *
 * That bounce is what `spec172-amenity-chips-smoke` was disabled for. Its
 * `test.fixme` blamed `RoutePermissionGuard` and the admin permission mirror,
 * and that diagnosis was wrong: `/auth/me` was answering 200 with the full
 * permission set the entire time. A wrong reason sitting under a correct
 * observation is nobody's job to re-check, which is how it stayed disabled.
 *
 * Seen-state lives in `users.settings.onboarding.adminTours` as
 * `{ [tourId]: seenVersion }` (`apps/api/src/routes/user/protected/tourProgress.ts`),
 * and `shouldOfferTour` offers a tour when `seenVersion` is absent, 0, or lower
 * than the tour's config version.
 *
 * The write merges into any existing map instead of replacing `settings`, so a
 * caller that already set other preferences keeps them.
 *
 * Deliberately NOT written with `jsonb_set(settings, '{onboarding,adminTours}',
 * …, true)`. That form creates only the LAST path element: when `onboarding` is
 * absent — which it is on every freshly signed-up account, the only kind this
 * helper is ever called on — `jsonb_set` returns the row UNCHANGED, reports one
 * row updated, and the redirect stays armed. Nesting `jsonb_build_object` builds
 * every missing level instead.
 *
 * @param options.userId - UUID of the user.
 * @throws When the row does not exist, or when the seen-map did not actually
 *   land in `settings.onboarding.adminTours`.
 */
export async function markAdminToursSeen(options: { readonly userId: string }): Promise<void> {
    const seen: Record<string, number> = {
        'admin.welcome': ADMIN_TOUR_SEEN_VERSION,
        'superAdmin.welcome': ADMIN_TOUR_SEEN_VERSION,
        'editor.welcome': ADMIN_TOUR_SEEN_VERSION,
        'host.welcome': ADMIN_TOUR_SEEN_VERSION
    };

    const rows = await execSQL<{ admin_tours: Record<string, number> | null }>(
        `UPDATE users
            SET settings = COALESCE(settings, '{}'::jsonb) || jsonb_build_object(
                    'onboarding',
                    COALESCE(settings -> 'onboarding', '{}'::jsonb) || jsonb_build_object(
                        'adminTours',
                        COALESCE(settings -> 'onboarding' -> 'adminTours', '{}'::jsonb) || $2::jsonb
                    )
                )
          WHERE id = $1
      RETURNING settings -> 'onboarding' -> 'adminTours' AS admin_tours`,
        [options.userId, JSON.stringify(seen)]
    );

    const stored = rows[0]?.admin_tours;
    if (!stored) {
        throw new Error(
            `markAdminToursSeen: no settings.onboarding.adminTours stored for ${options.userId} ` +
                '(no such user, or the JSON merge did not land)'
        );
    }
    // Read-back check: a fixture that quietly does nothing sends the test it
    // feeds into a state it
    // was never set up for, and the resulting failure points anywhere but here.
    for (const tourId of Object.keys(seen)) {
        if (stored[tourId] !== ADMIN_TOUR_SEEN_VERSION) {
            throw new Error(
                `markAdminToursSeen: '${tourId}' is ${String(stored[tourId])} after the write, ` +
                    `expected ${ADMIN_TOUR_SEEN_VERSION}. The admin welcome redirect is still armed.`
            );
        }
    }
}

/**
 * Refreshes a user's WEB session by signing in again with their credentials.
 * For the admin panel's session use {@link signInAdminSurface}.
 *
 * Better Auth still uses a cookie-based session cache (`<prefix>.session_data`,
 * Max-Age=300s; the prefix is `better-auth` locally and `hospeda-staging` on
 * staging, and `extractSessionCookie` keeps whatever prefix it gets), but since HOS-296 **roles no longer travel in it**: `users.role`
 * was dropped, so Better Auth's `additionalFields` (a plain column mapping) has
 * no role source at all, and `actorMiddleware` reads the hats from `user_role`
 * on every request. A role granted a millisecond ago is therefore visible to
 * the very next API call on the SAME cookie — re-signing in is no longer what
 * makes a promotion take effect.
 *
 * The helper is kept because callers may still want a session minted after some
 * other mutation of the `users` row that the cookie cache DOES carry (e.g.
 * `service_suspended`, `banned`, display name). Do not add it to a test purely
 * to "pick up a new role" — that reason expired with the scalar.
 *
 * @param user - The user whose session should be refreshed (needs email + password)
 * @param config - Optional API config override
 * @returns A freshly minted session cookie
 */
export async function refreshSession(
    user: Pick<CreatedUser, 'email' | 'password'>,
    config?: ApiHelperConfig
): Promise<string> {
    const { apiBaseUrl, webBaseUrl } = resolveBaseUrls(config);
    const signinResponse = await fetch(`${apiBaseUrl}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Origin: webBaseUrl },
        body: JSON.stringify({ email: user.email, password: user.password })
    });
    if (!signinResponse.ok) {
        throw new Error(
            `refreshSession: sign-in failed ${signinResponse.status} — ${await signinResponse.text()}`
        );
    }
    const sessionCookie = extractSessionCookie(signinResponse.headers.get('set-cookie'));
    if (!sessionCookie) {
        throw new Error('refreshSession: sign-in response missing session cookie');
    }
    return sessionCookie;
}

/**
 * Creates a USER, force-verifies email, and (optionally) grants one extra hat.
 * The most common one-call test setup helper.
 *
 * When a role other than USER is requested, {@link setUserRole} writes the hat
 * to `user_role` and the returned user holds `['USER', <requested>]` — the
 * baseline hat from signup plus the requested one. Callers that need the
 * account to hold ONLY the requested privileged hat cannot get that: an account
 * with zero roles is a data bug the API logs loudly (see `actorMiddleware`), and
 * every real account holds `USER`.
 *
 * A staff hat (`EDITOR`, `ADMIN`, `SUPER_ADMIN`) also gets an admin-surface
 * session appended to `sessionCookie` (HOS-2766, see {@link CreatedUser}).
 *
 * The session is re-minted after the grant. That is NOT what makes the role
 * visible any more (see {@link refreshSession} — roles are resolved per request
 * from `user_role`, not carried in the session cookie); it is kept only because
 * removing it changes the cookie every one of the ~40 calling test files runs
 * with, and that trade cannot be validated without a live e2e run.
 */
export async function createUser(
    options: {
        readonly role?: UserRole;
        readonly verifyEmail?: boolean;
    } = {},
    config?: ApiHelperConfig
): Promise<CreatedUser> {
    const user = await signupUser({}, config);
    if (options.verifyEmail !== false) {
        await forceVerifyEmail(user.id);
    }
    if (options.role && options.role !== 'USER') {
        await setUserRole(user.id, options.role);
        const freshCookie = await refreshSession(user, config);
        const sessionCookie = ADMIN_SURFACE_ROLES.includes(options.role)
            ? `${freshCookie}; ${await signInAdminSurface({ user }, config)}`
            : freshCookie;
        return { ...user, roles: ['USER', options.role], sessionCookie };
    }
    return user;
}

/**
 * Gives an existing user an active Tourist VIP subscription from the catalog.
 *
 * Migration `0144` seeds plans and versions but no `billing_option` rows, and
 * migration `0176` adds the real ones. The E2E seed (`seeds/e2e-seed.ts`) empties
 * the 0176 catalog on purpose (the seed reset preserves it elsewhere, HOS-1827),
 * so in E2E the option is missing. The helper creates the monthly option of the
 * current Tourist VIP version when it is missing and reuses it otherwise. A
 * data-modifying CTE is invisible to its sibling SELECT, so exactly one of the
 * two branches of `option_row` yields the id.
 */
export async function makeTouristVip(userId: string): Promise<void> {
    const rows = await execSQL<{ id: string }>(
        `WITH vip_version AS (
             SELECT plan_version.id, plan_version.vertical
             FROM plan
             JOIN plan_version ON plan_version.plan_id = plan.id
             WHERE plan.vertical = 'tourist'
               AND plan.slug = 'tourist-vip'
               AND plan_version.vertical = 'tourist'
               AND plan_version.current = true
             LIMIT 1
         ),
         inserted_option AS (
             INSERT INTO billing_option (plan_version_id, cycle, amount, currency)
             SELECT id, 'monthly', 250000, 'ARS' FROM vip_version
             ON CONFLICT (plan_version_id, cycle) DO NOTHING
             RETURNING id
         ),
         option_row AS (
             SELECT id FROM inserted_option
             UNION ALL
             SELECT billing_option.id
             FROM billing_option
             JOIN vip_version ON billing_option.plan_version_id = vip_version.id
             WHERE billing_option.cycle = 'monthly'
         )
         INSERT INTO subscription (
             user_id, vertical, plan_version_id, billing_option_id,
             payment_method, status, class
         )
         SELECT $1, vip_version.vertical, vip_version.id, option_row.id,
                'CARD', 'ACTIVE', 'PRINCIPAL'
         FROM vip_version, option_row
         LIMIT 1
         RETURNING id`,
        [userId]
    );
    if (!rows[0]) {
        throw new Error('makeTouristVip: current Tourist VIP catalog version not found');
    }
}

/**
 * Forces the user's set of hats to be exactly `{USER, role}` in `user_role`.
 *
 * Bypasses any business rule that would normally produce the hat (host
 * promotion on publish, lead approval, admin grant) — use only when
 * the test doesn't care about the path that produced it.
 *
 * **Semantics (HOS-296).** Before multi-role this wrote a scalar, so it was a
 * REPLACE: the caller was guaranteed the user held that role AND nothing else.
 * `security/sec-01-host-isolation` leans on both halves of that guarantee — its
 * two hosts must be hosts and nothing more — so a plain additive grant would
 * have been the wrong translation: it would silently leave behind any hat a
 * previous call had granted. This keeps the replace semantics and only carves
 * out the baseline `USER` hat, which every account holds and which `revokeRole`
 * refuses to remove in production (AC-5).
 *
 * Idempotent: the `(user_id, role)` primary key makes the insert a no-op when
 * the hat is already held, and the delete a no-op when there is nothing extra.
 * Insert runs BEFORE delete so the account never momentarily holds zero roles.
 *
 * @param userId - UUID of the user
 * @param role - The single privileged hat the user should end up holding
 */
export async function setUserRole(userId: string, role: UserRole): Promise<void> {
    // SELECT DISTINCT so that `setUserRole(id, 'USER')` does not try to insert
    // the same (user_id, role) pair twice within one statement.
    await execSQL(
        `INSERT INTO user_role (user_id, role, grant_reason)
         SELECT DISTINCT $1::uuid, wanted, 'e2e_fixture'
         FROM unnest(ARRAY[$2::role_enum, 'USER'::role_enum]) AS wanted
         ON CONFLICT (user_id, role) DO NOTHING`,
        [userId, role]
    );
    await execSQL(
        `DELETE FROM user_role
         WHERE user_id = $1 AND role <> $2::role_enum AND role <> 'USER'::role_enum`,
        [userId, role]
    );
}

/**
 * Direct shortcut for the HOST hat. Leaves the user holding `{USER, HOST}`.
 */
export async function promoteToHost(userId: string): Promise<void> {
    await setUserRole(userId, 'HOST');
}

interface MeResponse {
    // The route factory wraps the handler return inside { data: ... }.
    // The /me handler returns { actor: { id, roles, ... }, isAuthenticated, ... }
    // so the full envelope is: { success, data: { actor: { id, roles } }, metadata }.
    //
    // HOS-296: `actor.roles` is an ARRAY. This local type used to declare
    // `role?: string` — a hand-written mirror of a field the API no longer
    // emits, which the compiler cannot catch: the cast succeeds, the field is
    // `undefined`, and `getMe` would have returned `null` for every caller
    // (the `if (!actor.role) return null` guard below), turning every role
    // assertion into an assertion about nothing.
    data?: { actor?: { id: string; roles?: readonly string[] }; isAuthenticated?: boolean };
}

/**
 * Retrieves the actor that the API associates with the given session cookie.
 * Used by tests to assert role transitions after onboarding.
 *
 * @returns The actor id plus the hats it holds, or `null` when the session is
 *   not recognized / the response is not shaped as expected.
 */
export async function getMe(
    sessionCookie: string,
    config?: ApiHelperConfig
): Promise<{ readonly id: string; readonly roles: readonly string[] } | null> {
    const { apiBaseUrl, webBaseUrl } = resolveBaseUrls(config);
    const response = await fetch(`${apiBaseUrl}/api/v1/public/auth/me`, {
        headers: {
            cookie: sessionCookie,
            // Better Auth CSRF guard inspects the Origin header for session validation.
            // Direct fetch() calls do not send Origin automatically.
            Origin: webBaseUrl
        }
    });
    if (!response.ok) return null;
    const data = (await response.json()) as MeResponse;
    const actor = data.data?.actor;
    if (!actor?.id || !Array.isArray(actor.roles)) return null;
    return { id: actor.id, roles: actor.roles.filter((role) => typeof role === 'string') };
}

interface OnboardingStartResponse {
    data?: {
        status: 'created';
        accommodationId?: string;
        accommodationSlug?: string;
    };
}

/**
 * Calls the host-onboarding endpoint (the same one driven by
 * /publicar/nueva on the web app). Used for HOST-01 setups and HOST-07
 * create-always / republish tests. Since BETA-197 the endpoint always
 * returns `status: 'created'` (auto-resume was removed).
 *
 * The API schema (AccommodationCreateDraftHttpSchema) expects:
 *   - `type`: AccommodationTypeEnum value (APARTMENT, HOUSE, etc.) — uppercase.
 *   - `destinationId`: UUID string.
 *
 * This helper accepts both `destinationId` and the legacy `cityDestinationId`
 * alias (for backward compatibility with existing test callers) and maps both
 * to the correct `destinationId` field in the JSON body. The `type` value is
 * uppercased automatically so callers that pass `'house'` still work.
 */
export async function startHostOnboarding(
    options: {
        readonly sessionCookie: string;
        readonly name: string;
        readonly summary: string;
        readonly type: string;
        /** Canonical field name matching AccommodationCreateDraftHttpSchema. */
        readonly destinationId?: string;
        /** @deprecated Use `destinationId` instead. Kept for backward compatibility. */
        readonly cityDestinationId?: string;
    },
    config?: ApiHelperConfig
): Promise<{
    readonly status: 'created';
    readonly accommodationId: string | null;
    readonly accommodationSlug: string | null;
}> {
    const { apiBaseUrl, webBaseUrl } = resolveBaseUrls(config);
    // Support legacy `cityDestinationId` callers — map to `destinationId`.
    const destinationId = options.destinationId ?? options.cityDestinationId;
    // The API enum requires uppercase (HOUSE, APARTMENT, etc.).
    const accommodationType = options.type.toUpperCase();
    const response = await fetch(`${apiBaseUrl}/api/v1/protected/host-onboarding/start`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            // Better Auth CSRF guard inspects the Origin header on ALL requests —
            // including session validation on protected routes. Direct fetch() calls
            // do not send Origin automatically; we must set it explicitly so the
            // auth middleware can reconstruct the session from the cookie.
            Origin: webBaseUrl,
            cookie: options.sessionCookie
        },
        body: JSON.stringify({
            name: options.name,
            summary: options.summary,
            type: accommodationType,
            destinationId
        })
    });
    if (!response.ok) {
        throw new Error(
            `startHostOnboarding failed: ${response.status} — ${await response.text()}`
        );
    }
    const data = (await response.json()) as OnboardingStartResponse;
    if (!data.data) {
        throw new Error('startHostOnboarding: response missing data');
    }
    return {
        status: data.data.status,
        accommodationId: data.data.accommodationId ?? null,
        accommodationSlug: data.data.accommodationSlug ?? null
    };
}

/**
 * Picks a CITY destination from the seeded data. Tests that don't care
 * which city is used can rely on this returning a stable seed entry.
 */
export async function getAnyCityDestinationId(): Promise<string> {
    const rows = await execSQL<{ id: string }>(
        `SELECT id FROM destinations
         WHERE destination_type = 'CITY' AND deleted_at IS NULL
         ORDER BY created_at ASC
         LIMIT 1`
    );
    const id = rows[0]?.id;
    if (!id) {
        throw new Error(
            'getAnyCityDestinationId: no CITY destination found — seed the E2E database first'
        );
    }
    return id;
}

/**
 * Creates an accommodation owned by `ownerId` directly via SQL, born in
 * `publicationStatus` (default `DRAFT`). Use when a test needs an accommodation
 * but doesn't want to drive the full host-onboarding UI flow. Pass
 * `PublicationStatusEnum.PUBLISHED` for a listing the public surface must show
 * (HOS-1641: `publication_status` is the only publication column; the old
 * `lifecycle_state` / `visibility` / `moderation_state` trio is gone).
 *
 * `extraInfo` defaults to a COMPLETE capacity payload (`capacity`, `bedrooms`,
 * `bathrooms`) and `policies` to `{ paymentMethods: ['cash'], minNights: 1 }`
 * (the minimum stay lives in `policies` since HOS-2060), so accommodations
 * created through this helper clear `AccommodationService.publish()`'s
 * capacity-completeness guard (HOS-152) and reach the behaviour the calling
 * spec actually targets (subscription-required, qzpay-timeout,
 * tx-compensation, api-down) instead of failing earlier with a capacity
 * `VALIDATION_ERROR`. Pass `extraInfo: {}` or `policies: {}` (or a partial
 * object) explicitly to test the incomplete-capacity path.
 */
export async function createAccommodation(options: {
    readonly ownerId: string;
    readonly destinationId?: string;
    readonly slugPrefix?: string;
    readonly publicationStatus?: PublicationStatusEnum;
    readonly extraInfo?: Record<string, unknown>;
    /** House rules (`policies`, HOS-2060); defaults to cash and a one-night minimum. */
    readonly policies?: Record<string, unknown>;
    /** Skip the normal active-trial fixture to exercise the PRE_TRIAL publish flow. */
    readonly withTrial?: boolean;
    /** Seed the main image required by the accommodation publish-completeness evaluator. */
    readonly complete?: boolean;
}): Promise<CreatedAccommodation> {
    const destinationId = options.destinationId ?? (await getAnyCityDestinationId());
    const slug = `${options.slugPrefix ?? 'e2e-acc'}-${Date.now().toString(36)}-${randomToken(2)}`;
    const publicationStatus = options.publicationStatus ?? PublicationStatusEnum.DRAFT;
    const extraInfo = options.extraInfo ?? {
        capacity: 4,
        bedrooms: 2,
        bathrooms: 1
    };
    const policies = options.policies ?? { paymentMethods: ['cash'], minNights: 1 };
    const rows = await execSQL<{ id: string }>(
        `INSERT INTO accommodations (
             slug, name, summary, description, type,
             owner_id, destination_id, extra_info, policies,
             publication_status, inactive_since, deadlines_version,
             created_at, updated_at
         ) VALUES (
             $1, $2, $3, $4, $5::accommodation_type_enum,
             $6, $7, $9::jsonb, $10::jsonb,
             $8::publication_status_enum, NOW(), 1,
             NOW(), NOW()
         ) RETURNING id`,
        [
            slug,
            'E2E Test Accommodation',
            'E2E summary',
            'E2E test accommodation for SPEC-092 fixtures.',
            'HOUSE',
            options.ownerId,
            destinationId,
            publicationStatus,
            JSON.stringify(extraInfo),
            JSON.stringify(policies)
        ]
    );
    const id = rows[0]?.id;
    if (!id) throw new Error('createAccommodation: insert returned no id');
    if (options.complete) {
        await execSQL(
            `INSERT INTO accommodation_media
                 (accommodation_id, url, state, is_featured, sort_order, moderation_state)
             VALUES ($1, $2, 'visible', true, 0, 'APPROVED')`,
            [id, `https://cdn.example.test/${slug}-main.jpg`]
        );
    }
    if (options.withTrial ?? true) {
        await ensureListingOwnerTrial(getDbPool(), options.ownerId, VerticalEnum.ACCOMMODATION);
    }
    return {
        id,
        slug,
        ownerId: options.ownerId,
        destinationId
    };
}

/**
 * Signs in an already-existing user (seeded or previously created) and
 * returns their session cookie. Use this for tests that authenticate as a
 * known seeded account (e.g. the venue/experience owner Julieta) rather than
 * creating a fresh user per test.
 *
 * The underlying mechanism is identical to the sign-in step inside
 * `signupUser`: POST to `/api/auth/sign-in/email` with the required Better
 * Auth CSRF `Origin` header.
 *
 * @param options.email    - Existing user's email address.
 * @param options.password - Existing user's password.
 * @returns The session cookie string to use in `cookie` request headers or
 *   `page.context().addCookies()`.
 */
export async function signInExistingUser(
    options: {
        readonly email: string;
        readonly password: string;
    },
    config?: ApiHelperConfig
): Promise<string> {
    const { apiBaseUrl, webBaseUrl } = resolveBaseUrls(config);
    const signinResponse = await fetch(`${apiBaseUrl}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            // Better Auth CSRF guard requires a trusted Origin on state-changing
            // endpoints. Direct fetch() calls do not send Origin automatically.
            Origin: webBaseUrl
        },
        body: JSON.stringify({ email: options.email, password: options.password })
    });
    if (!signinResponse.ok) {
        throw new Error(
            `signInExistingUser: sign-in failed ${signinResponse.status} ${signinResponse.statusText} — ${await signinResponse.text()}`
        );
    }
    const sessionCookie = extractSessionCookie(signinResponse.headers.get('set-cookie'));
    if (!sessionCookie) {
        throw new Error('signInExistingUser: sign-in response missing session cookie');
    }
    return sessionCookie;
}

/**
 * Signs a user in on the ADMIN panel's Better Auth instance (HOS-2766) and
 * returns that session's cookies.
 *
 * Since HOS-2766 the admin has its own instance at `/api/admin-auth`, with its
 * own cookie prefix (`hospeda-admin` locally, `hospeda-staging-admin` on
 * staging) and secret. A web session no longer opens the admin panel or the
 * `/api/v1/admin/*` tier; this cookie does. It sends the admin origin as
 * `Origin`, the same as the admin's sign-in page, to pass Better Auth's CSRF
 * check.
 *
 * @param input.user - Account to sign in (email + password).
 * @param config - Optional base URL overrides.
 * @returns The admin session cookie string (`name=value; name=value`), ready
 *   for a `cookie` header or `page.context().addCookies()`.
 * @throws Error when the sign-in fails or sets no cookie.
 */
export async function signInAdminSurface(
    input: { readonly user: Pick<CreatedUser, 'email' | 'password'> },
    config?: ApiHelperConfig
): Promise<string> {
    const { apiBaseUrl, adminBaseUrl } = resolveBaseUrls(config);
    const response = await fetch(`${apiBaseUrl}${ADMIN_AUTH_BASE_PATH}/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Origin: adminBaseUrl },
        body: JSON.stringify({ email: input.user.email, password: input.user.password })
    });
    if (!response.ok) {
        throw new Error(
            `signInAdminSurface: sign-in failed ${response.status} — ${await response.text()}`
        );
    }
    const sessionCookie = extractSessionCookie(response.headers.get('set-cookie'));
    if (!sessionCookie) {
        throw new Error('signInAdminSurface: sign-in response missing session cookie');
    }
    return sessionCookie;
}

/**
 * Creates a conversation row for an authenticated guest on a specific accommodation.
 * The host is derived from the accommodation's owner_id — no host column exists.
 * Used by MSG-01 and resilience tests that need a pre-existing conversation.
 *
 * SPEC-105 T-105-04: fixed column drift — conversations table has user_id (guest)
 * and accommodation_id only; host is always resolved via accommodations.owner_id.
 * Valid statuses: PENDING_VERIFICATION | PENDING_OWNER | PENDING_GUEST | OPEN | CLOSED | BLOCKED.
 */
export async function createConversation(options: {
    readonly guestUserId: string;
    readonly accommodationId: string;
}): Promise<{ readonly id: string }> {
    const rows = await execSQL<{ id: string }>(
        `INSERT INTO conversations (
             user_id, accommodation_id,
             status, created_at, updated_at
         ) VALUES ($1, $2, 'OPEN', NOW(), NOW())
         RETURNING id`,
        [options.guestUserId, options.accommodationId]
    );
    const id = rows[0]?.id;
    if (!id) throw new Error('createConversation: insert returned no id');
    return { id };
}

function extractSessionCookie(setCookieHeader: string | null): string | null {
    if (!setCookieHeader) return null;
    // Better Auth emits TWO cookies: `<prefix>.session_token` and
    // `<prefix>.session_data`. BOTH must be forwarded — sending only
    // session_token is not enough for the session to be recognized.
    //
    // The prefix is NOT fixed: `better-auth` (web, local/prod),
    // `hospeda-staging` (web, staging), `hospeda-admin` and
    // `hospeda-staging-admin` (the admin instance, HOS-2766). Nothing below
    // matches on it: every cookie in the header is kept, whatever its name.
    //
    // Node.js fetch returns all Set-Cookie headers joined by `, `. We split
    // on `, ` boundaries before a new cookie name. Cookie names follow the
    // pattern `[word chars].[word chars]` (e.g. `hospeda-admin.session_data`),
    // so the lookahead MUST include `.` and `-` in the character class —
    // without them the regex fails to split at the second cookie and only the
    // first one is extracted, causing 401 on all subsequent requests.
    //
    // Better Auth URL-encodes cookie values in the Set-Cookie header
    // (e.g. `%3D` for `=`). The Cookie request header accepts the decoded
    // form just fine, so we decode for readability.
    const cookies = setCookieHeader
        .split(/,(?=\s*[A-Za-z0-9_.-]+=)/)
        .map((entry) => {
            const nameValue = entry.split(';')[0]?.trim();
            if (!nameValue) return null;
            const eqIdx = nameValue.indexOf('=');
            if (eqIdx === -1) return nameValue;
            const name = nameValue.slice(0, eqIdx);
            const rawValue = nameValue.slice(eqIdx + 1);
            try {
                return `${name}=${decodeURIComponent(rawValue)}`;
            } catch {
                // Malformed percent-encoding — return raw value as-is.
                return nameValue;
            }
        })
        .filter((entry): entry is string => Boolean(entry));
    return cookies.length > 0 ? cookies.join('; ') : null;
}
