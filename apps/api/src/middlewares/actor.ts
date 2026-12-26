/**
 * Universal Actor Middleware.
 *
 * Creates and injects an Actor into the Hono context for all routes.
 * Reads the authenticated user from context (set by auth middleware)
 * and resolves permissions from the database. Unauthenticated requests
 * receive a guest actor with minimal public access.
 *
 * @module actor-middleware
 */

import {
    PermissionEnum,
    RoleEnum,
    withoutPanelAccessForOtherRoles,
    withoutSuperAdminExclusivePermissions
} from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { getUserRoles } from '@repo/service-core';
import type { MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { setRequestContextActor } from '../lib/request-context';
import { resolveSandboxAccountFlag } from '../lib/sandbox-account';
import { createGuestActor } from '../utils/actor';
import { env } from '../utils/env';
import { apiLogger } from '../utils/logger';
import { redactSecretPaths } from '../utils/redact-secret-path';
import {
    getPermissionsForRoles,
    readPermissionsForRolesUncached
} from '../utils/role-permissions-cache';
import {
    getUserPermissionsWithEffect,
    readUserPermissionsWithEffectUncached,
    type UserPermissionsWithEffect
} from '../utils/user-permissions-cache';

/**
 * Schema for validating mock actor permissions.
 * @internal TEST-ONLY
 */
const MockPermissionsSchema = z.array(z.nativeEnum(PermissionEnum));

/**
 * Check if mock actor headers are allowed.
 * @internal TEST-ONLY .. Never enable in production or staging!
 *
 * Mock actor headers are ONLY accepted when ALL conditions are met:
 * - NODE_ENV === 'test'
 * - ALLOW_MOCK_ACTOR === 'true' (explicit opt-in)
 * - CI !== 'true' (never in CI pipelines with real tokens)
 *
 * Headers:
 * - x-mock-actor-id: UUID of the mock actor
 * - x-mock-actor-role: Role enum value, or a comma-separated list of them
 *   (HOS-296 — an actor now holds a SET of roles)
 * - x-mock-actor-permissions: JSON array of permissions
 */
const isMockActorAllowed = (): boolean => {
    return env.NODE_ENV === 'test' && env.HOSPEDA_ALLOW_MOCK_ACTOR === true && env.CI !== 'true';
};

/**
 * Resolves the roles an authenticated user holds, with an EXPLICIT failure
 * policy (HOS-296).
 *
 * Of the two sibling reads in this middleware, only `getPermissionsForRoles`
 * degrades to an empty set on error. This one deliberately does NOT, and the
 * asymmetry is the point:
 *
 * - Degrading the ROLE-PERMISSION read removes capabilities from an identity
 *   that is still correct. It fails closed and the worst outcome is a spurious
 *   403.
 * - The per-user overrides read (`getUserPermissionsWithEffect`) THROWS instead
 *   (HOS-1674): degrading it would drop the `deny` overrides and hand back
 *   permissions an override takes away, which fails OPEN. Its error reaches the
 *   middleware's catch and is answered like a failed role read.
 * - Degrading a ROLE read changes WHO the actor is. A `SUPER_ADMIN` would
 *   silently become a plain `USER`, every admin surface would answer 403 with
 *   nothing explaining it, and any code that reads "not staff" as "scope this
 *   to the owner" would produce a different response body for the same URL —
 *   the exact shape of a cache-poisoning bug.
 *
 * So a failed role read is an outage, surfaced as a retryable 503 rather than
 * as a quietly downgraded session.
 *
 * An EMPTY result is treated identically to a failed one. Zero rows is a data
 * bug, never a legitimate state — signup grants the baseline `USER` hat and
 * `revokeRole` refuses to remove the last one — and falling back to `[USER]`
 * would produce exactly the outcome this policy exists to prevent: on a
 * database that has the `user_role` table but no rows (a documented state in
 * the backfill runbook, and one Drizzle will not re-migrate), EVERY signed-in
 * account, super admins included, would silently become a plain `USER` and
 * lock itself out of the admin panel with no in-app route to self-repair.
 *
 * KNOWN TRADE-OFF (deliberately not fixed here): `actorMiddleware` is global,
 * so this policy also reaches `/api/v1/public/*`. A transient failure therefore
 * serves 503 to signed-in visitors on public pages while anonymous ones are
 * unaffected. Narrowing the middleware's scope so public routes resolve a guest
 * actor instead is an architectural change out of scope for HOS-296; the
 * fail-loud identity guarantee was judged the more important of the two.
 *
 * @param params.userId - Authenticated user id.
 * @returns Every role the user holds; never empty.
 * @throws {HTTPException} 503 when the role set cannot be resolved, or resolves
 *   to an empty set.
 */
const resolveHeldRoles = async (params: { userId: string }): Promise<readonly RoleEnum[]> => {
    let roles: readonly RoleEnum[];

    try {
        roles = await getUserRoles({ userId: params.userId });
    } catch (error) {
        apiLogger.error(
            `Failed to resolve the role set for user ${params.userId}: ${
                error instanceof Error ? error.message : String(error)
            }. Refusing to degrade to a partial identity.`
        );
        throw new HTTPException(503, { message: 'Service temporarily unavailable' });
    }

    if (roles.length === 0) {
        apiLogger.error(
            `User ${params.userId} holds no roles in user_role. This is a data integrity problem — every account must hold at least the baseline ${RoleEnum.USER} hat. Refusing to degrade to a partial identity.`
        );
        throw new HTTPException(503, { message: 'Service temporarily unavailable' });
    }

    return roles;
};

/**
 * Where {@link resolveEffectivePermissions} reads the role union and the per-user
 * overrides from: the process caches (the request path), or the database directly
 * with every failure thrown (a decision that must never act on a stale or degraded
 * set, such as action 24 reading its subject, Coord-240).
 */
export type EffectivePermissionsRead = 'cached' | 'uncached';

/**
 * The readers of each {@link EffectivePermissionsRead} mode, resolved in the call
 * (never at module level: tests replace the cache modules with partial mocks).
 */
function effectivePermissionSources(read: EffectivePermissionsRead): {
    readonly rolePermissions: (params: {
        roles: readonly RoleEnum[];
    }) => Promise<readonly PermissionEnum[]>;
    readonly overrides: (params: { readonly userId: string }) => Promise<UserPermissionsWithEffect>;
} {
    switch (read) {
        case 'cached':
            return {
                rolePermissions: getPermissionsForRoles,
                overrides: getUserPermissionsWithEffect
            };
        case 'uncached':
            return {
                rolePermissions: readPermissionsForRolesUncached,
                overrides: readUserPermissionsWithEffectUncached
            };
        default: {
            const exhaustive: never = read;
            throw new Error(`Unhandled permission read: ${String(exhaustive)}`);
        }
    }
}

/**
 * The single resolution of an account's effective permissions (HOS-296, SPEC-170),
 * shared by the actor middleware and by every decision that needs another
 * account's set (action 24 reading its subject, Coord-240):
 *
 * 1. an account HOLDING SUPER_ADMIN gets every permission, without a database
 *    read — the hat wins regardless of what else the account wears;
 * 2. otherwise, the UNION of the `role_permission` rows of every held role,
 *    plus the per-user grants;
 * 3. minus the per-user denies, applied LAST over the whole union, so a deny
 *    beats a grant arriving from ANY held role (R-1). A SUPER_ADMIN never
 *    reaches this step, so a deny can never strip a super.
 *
 * @param input.userId - The account whose set is resolved.
 * @param input.roles - Every role it holds.
 * @param input.read - `cached` (default, the request path) or `uncached`.
 * @returns `{ permissions }`, the effective set after step 3 denies and step 4 subtracts permissions reserved for SUPER_ADMIN.
 */
export async function resolveEffectivePermissions(input: {
    readonly userId: string;
    readonly roles: readonly RoleEnum[];
    readonly read?: EffectivePermissionsRead;
}): Promise<{ readonly permissions: readonly PermissionEnum[] }> {
    if (input.roles.includes(RoleEnum.SUPER_ADMIN)) {
        return { permissions: Object.values(PermissionEnum) };
    }
    const sources = effectivePermissionSources(input.read ?? 'cached');
    const rolePermissions = await sources.rolePermissions({ roles: input.roles });
    const userOverrides = await sources.overrides({ userId: input.userId });
    const effectivePermissions = new Set<PermissionEnum>([
        ...rolePermissions,
        ...userOverrides.grants
    ]);
    for (const deniedPermission of userOverrides.denies) {
        effectivePermissions.delete(deniedPermission);
    }
    return {
        permissions: withoutPanelAccessForOtherRoles({
            roles: input.roles,
            permissions: withoutSuperAdminExclusivePermissions({
                permissions: Array.from(effectivePermissions)
            })
        })
    };
}

/**
 * The shape of an authenticated user that {@link buildActorForUser} reads.
 *
 * Structural on purpose: it is satisfied by the Better Auth session user that
 * the session middleware places on the Hono context, and by any other
 * credential path (for example a bearer-token middleware) that can supply the
 * same few fields.
 */
export interface ActorSourceUser {
    readonly id?: string | null;
    readonly name?: unknown;
    readonly email?: unknown;
    readonly image?: unknown;
    readonly emailVerified?: unknown;
    readonly mustChangePassword?: unknown;
}

/**
 * Builds the {@link Actor} for an authenticated user: the held role set read
 * from `user_role`, the effective permissions ({@link resolveEffectivePermissions})
 * and the profile fields forwarded from the user object.
 *
 * A user without an id resolves to the guest actor. Failure policy for the
 * role and permission reads is unchanged and lives in {@link resolveHeldRoles}:
 * an unresolvable or empty role set throws a 503 `HTTPException`; any other
 * read error propagates to the caller.
 *
 * @param input - Options object (RO-RO).
 * @param input.user - The authenticated user, or `null`/`undefined` for none.
 * @param input.mockRoles - TEST-ONLY roles that replace the `user_role` read
 *   (set by the mock-auth middleware, whose fabricated user has no rows).
 * @returns The resolved actor; the guest actor when there is no user id.
 * @throws {HTTPException} 503 when the role set cannot be resolved.
 */
export async function buildActorForUser(input: {
    readonly user: ActorSourceUser | null | undefined;
    readonly mockRoles?: readonly RoleEnum[] | undefined;
}): Promise<Actor> {
    const { user } = input;
    if (!user?.id) {
        return createGuestActor();
    }
    // HOS-296: the role set is NOT on the session user any more.
    //
    // `users.role` was dropped, so Better Auth's `additionalFields`
    // — a plain column mapping — has no source for it and the
    // session object carries no role at all. The hats live in
    // `user_role`, one row each, and are read here per request.
    //
    // A per-request value the plain-column session cannot express.
    // Resolving them here is what makes them travel for free on
    // `GET /api/v1/public/auth/me`, which is the one contract every
    // downstream consumer reads (HOS-296 OQ-4, actor-only).
    //
    // The read is UNCACHED and runs once per authenticated
    // request. A 60s process-local cache was tried and removed —
    // see `getUserRoles`' JSDoc for why (pre-commit invalidation).
    //
    // An account with zero rows is a data bug, not a legitimate
    // state, and is treated as an outage rather than degraded to
    // `[USER]`. Failure policy, including the empty-set case and
    // its public-route trade-off: see `resolveHeldRoles`.
    //
    // TEST-ONLY short-circuit: when the mock-auth middleware
    // fabricated the session user it also fabricated its hats,
    // because that user has no `user_role` rows to read.
    //
    // HOS-2184: the sandbox flag is read alongside, from the user row and
    // never from the session object (see `lib/sandbox-account.ts`). The
    // mock-auth user exists in no database, so its flag is fabricated with
    // its hats: `false`, the only value such a user could ever carry.
    const [userRoles, isSandboxAccount]: readonly [readonly RoleEnum[], boolean] =
        input.mockRoles === undefined
            ? await Promise.all([
                  resolveHeldRoles({ userId: user.id }),
                  resolveSandboxAccountFlag({ userId: user.id })
              ])
            : [input.mockRoles, false];

    // Better Auth maps its virtual `name` field to `display_name`
    // (see apps/api/src/lib/auth.ts: user.fields.name = 'displayName')
    // and exposes it on the session user object as `.name`. The
    // `image` field is auto-populated by Better Auth on OAuth
    // signin (Google `picture` claim, Facebook profile photo) and
    // mirrors `users.image`. We forward name, email, and image
    // onto the actor so /auth/me can surface them to the web
    // UserMenu without a separate fetch (SPEC-113 — keeps the
    // navbar name + avatar in sync after profile mutations).
    const userName = typeof user.name === 'string' ? user.name : undefined;
    const userEmail = typeof user.email === 'string' ? user.email : undefined;
    const userImage = typeof user.image === 'string' ? user.image : undefined;
    // Better Auth's session.user mirrors `users.email_verified` here.
    // We forward the flag onto Actor so NewsletterSubscriberService.subscribe
    // can branch between direct-to-active (verified) and the
    // NEWSLETTER_ACCOUNT_EMAIL_UNVERIFIED block (unverified) without a
    // second DB read on every call.
    const userEmailVerified =
        typeof user.emailVerified === 'boolean' ? user.emailVerified : undefined;
    // HOS-296: `users.must_change_password` rides on the actor.
    //
    // It is a Better Auth `additionalField`, so it only ever
    // existed on the native `get-session` response. Once `apps/web`
    // stopped reading that endpoint (it no longer carries the role
    // set), the venue/experience owner password gate would either have died
    // silently or cost a second round-trip on every protected
    // route. Forwarding it here makes `/auth/me` the single source
    // for everything the middleware needs.
    //
    // Normalised to a strict boolean: the column is nullable, and
    // the gate's semantics are "block only on an explicit true".
    const userMustChangePassword = user.mustChangePassword === true;

    // The effective set comes from the ONE resolver every reader
    // shares (`resolveEffectivePermissions`, Coord-240): the
    // SUPER_ADMIN short-circuit, the role union and the
    // grant/deny overrides, in that order.
    const { permissions } = await resolveEffectivePermissions({
        userId: user.id,
        roles: userRoles
    });
    return {
        id: user.id,
        roles: userRoles,
        permissions: [...permissions],
        name: userName,
        email: userEmail,
        emailVerified: userEmailVerified,
        image: userImage,
        mustChangePassword: userMustChangePassword,
        isSandboxAccount
    };
}

/**
 * Routes on which a FAILED actor resolution degrades to the guest actor
 * instead of answering 503 (HOS-1141).
 *
 * ## The rule, and why this list is not a loophole
 *
 * {@link resolveHeldRoles} fails LOUD by default, and that default is right for
 * almost every route: degrading a role read changes WHO the actor is, and a
 * `SUPER_ADMIN` silently becoming a plain `USER` is a different response body
 * for the same URL. Every route on which identity changes the ANSWER keeps that
 * behaviour.
 *
 * These paths are the exception because identity does not change the answer on
 * them — it only decorates a record. Adding a path here is a claim that a
 * signed-out and a signed-in caller receive the SAME response, and it must not
 * be made for any route where that is false.
 *
 * ## Why the QR resolution route qualifies
 *
 * `GET /api/v1/public/qr/{slug}` answers where a printed code points and records
 * the scan. Its response body is byte-identical for a guest and for a signed-in
 * scanner — the actor is read for exactly ONE thing, the nullable
 * `qr_code_scans.user_id` column. Meanwhile the route is the critical function
 * of the entire QR system: a printed code that leads nowhere CANNOT be
 * corrected, which is the premise the whole epic rests on.
 *
 * So without this entry, forwarding the scanner's cookie in order to populate
 * one metrics column would have ADDED a way for the redirect to fail that it did
 * not previously have — inverting the priority. Measured before the fix, with
 * `getUserRoles` throwing:
 *
 * ```
 * HTTP status ............ 503
 * handler reached? ....... findOne calls = 0
 * scan row written? ...... createScan calls = 0
 * ```
 *
 * A signed-in visitor got a dead sticker because a role table was briefly
 * unreadable. The performance cost of resolving a session for a signed-in
 * scanner is ACCEPTED — that is slow, not broken, and it is bounded. What is not
 * accepted is it becoming a way to break the 302.
 *
 * This is the narrow version of the fix HOS-296 explicitly deferred: see the
 * "KNOWN TRADE-OFF" note on {@link resolveHeldRoles}, which names public routes
 * resolving a guest actor as the change it was leaving out of scope. One path,
 * not `/public/*` wholesale.
 *
 * DO NOT "tidy" this away by propagating the error: the whole point is that the
 * scan is annotated with less rather than the visit being lost.
 *
 * ## Exported ONLY so it can be frozen
 *
 * Nothing in `src/` imports this; the middleware below is its only consumer.
 * It is exported so `test/middlewares/actor-optional-allowlist.guard.test.ts`
 * can freeze its LENGTH and its literal pattern, because a second entry here is
 * otherwise completely silent — a planted `/^\/api\/v1\/admin\/.*$/`, which
 * hands the fail-open to every admin route in the product, was measured passing
 * 2679 tests across 56 files.
 */
export const ACTOR_OPTIONAL_PATH_PATTERNS: readonly RegExp[] = [
    /** `GET /api/v1/public/qr/{slug}` — the printed-code redirect (HOS-1141). */
    /^\/api\/v1\/public\/qr\/[^/]+\/?$/
];

/**
 * Whether a failed actor resolution on this request may degrade to a guest
 * actor rather than answering 503.
 *
 * ## Exported for the same reason as the array, and it is NOT redundant
 *
 * Freezing {@link ACTOR_OPTIONAL_PATH_PATTERNS} pins the DATA; this pins the
 * CODE THAT READS IT. Rewriting this body to `=> true` opens the fail-open on
 * every route in the API while leaving the array untouched — so the length, the
 * literal patterns and the semantic block all still pass. The guard has to
 * assert both or it only covers half of what it appears to cover.
 *
 * That gap was real and measured, not hypothetical: it is the same shape as the
 * one that bit HOS-1139, where a guard covered the instance and not the class.
 *
 * @param params - Options object (RO-RO).
 * @param params.path - The request path, as `c.req.path` reports it.
 * @returns `true` when the route tolerates an anonymous fallback.
 */
export const actorIsOptionalFor = (params: { path: string }): boolean =>
    ACTOR_OPTIONAL_PATH_PATTERNS.some((pattern) => pattern.test(params.path));

/**
 * Universal actor middleware that runs on all routes.
 * Reads the authenticated user from context (set by auth middleware)
 * and builds the appropriate Actor with permissions.
 *
 * For authenticated users:
 * - SUPER_ADMIN gets all permissions without DB lookup
 * - Other roles get permissions from the database via UserCache
 *
 * For unauthenticated requests:
 * - Creates a guest actor with public access only
 *
 * @returns Middleware that injects actor into context
 */
export const actorMiddleware = (): MiddlewareHandler => {
    return async (c, next) => {
        /**
         * @internal TEST-ONLY: Mock actor headers for E2E tests.
         * These headers are ONLY processed when:
         * - NODE_ENV === 'test'
         * - ALLOW_MOCK_ACTOR === 'true'
         *
         * @warning NEVER enable ALLOW_MOCK_ACTOR in production or staging!
         */
        if (isMockActorAllowed()) {
            const mockActorId = c.req.header('x-mock-actor-id');
            const mockActorRole = c.req.header('x-mock-actor-role');
            const mockActorPermissions = c.req.header('x-mock-actor-permissions');

            if (mockActorId && mockActorRole && mockActorPermissions) {
                // Validate the mock actor's role SET. The header stays a single
                // value in the common case; a comma-separated list lets a test
                // exercise a multi-hat actor without a second header.
                const roleValidation = z
                    .array(z.nativeEnum(RoleEnum))
                    .nonempty()
                    .safeParse(mockActorRole.split(',').map((value) => value.trim()));
                if (!roleValidation.success) {
                    throw new HTTPException(400, {
                        message: `Invalid mock actor role: ${mockActorRole}. Must be one of: ${Object.values(RoleEnum).join(', ')}`
                    });
                }

                // Parse and validate permissions with proper error handling
                let parsedPermissions: PermissionEnum[];
                try {
                    const rawPermissions = JSON.parse(mockActorPermissions);
                    const permissionsValidation = MockPermissionsSchema.safeParse(rawPermissions);

                    if (!permissionsValidation.success) {
                        throw new HTTPException(400, {
                            message: `Invalid mock actor permissions format: ${permissionsValidation.error.message}`
                        });
                    }

                    parsedPermissions = permissionsValidation.data;
                } catch (error) {
                    if (error instanceof HTTPException) {
                        throw error;
                    }
                    // JSON parse error
                    throw new HTTPException(400, {
                        message: `Invalid mock actor permissions JSON: ${error instanceof Error ? error.message : 'Parse error'}`
                    });
                }

                const actor: Actor = {
                    id: mockActorId,
                    roles: roleValidation.data,
                    permissions: parsedPermissions
                };

                apiLogger.debug(
                    `Using mock actor for testing: actorId=${mockActorId}, roles=${roleValidation.data.join(',')}, permissionsCount=${parsedPermissions.length}`
                );

                c.set('actor', actor);
                await next();
                return;
            }
        }

        // Read authenticated user from context (set by auth middleware)
        const user = c.get('user');
        let actor: Actor;

        if (user?.id) {
            try {
                actor = await buildActorForUser({
                    user,
                    mockRoles: c.get('mockUserRoles')
                });
            } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);

                // HOS-1141: on a route where identity only DECORATES the answer,
                // losing the identity must not cost the answer.
                //
                // The scanner still reaches their destination and the scan is
                // still counted — with `user_id` null, because a guest actor is
                // all that could honestly be resolved. Anyone tempted to "fix"
                // this by rethrowing should read `ACTOR_OPTIONAL_PATH_PATTERNS`
                // first: a printed QR that leads nowhere cannot be corrected, so
                // a metrics column may never be a reason for the redirect to
                // fail. Logged at `error` level, not `warn`, so a systematic
                // outage stays as visible here as it is on the 503 path.
                //
                // It falls THROUGH to the shared `c.set('actor', ...)` below
                // rather than calling `next()` itself, so the guest path taken on
                // failure is the exact same path an ordinary anonymous request
                // takes — including the request-context enrichment, which already
                // no-ops for a guest-only actor.
                if (actorIsOptionalFor({ path: c.req.path })) {
                    apiLogger.error(
                        `Error building user actor on an actor-optional route (${redactSecretPaths({ value: c.req.path })}); continuing as guest: ${detail}`
                    );
                    actor = createGuestActor();
                } else {
                    apiLogger.error('Error building user actor:', detail);
                    throw new HTTPException(503, {
                        message: 'Service temporarily unavailable'
                    });
                }
            }
        } else {
            // Unauthenticated request .. use GUEST actor
            actor = createGuestActor();
        }

        // Inject actor into context
        c.set('actor', actor);

        // Enrich the AsyncLocalStorage request context with the resolved actor
        // so logs emitted by packages that don't have access to Hono's Context
        // can still be attributed to the actor. Guest actors have no meaningful
        // identity, so we only set when a real user id is present.
        // HOS-296: "is this a guest" is now "does the actor hold ONLY the GUEST
        // hat". `createGuestActor()` produces exactly `[GUEST]`, and no real
        // account is ever granted it, so an actor carrying any other role is a
        // real identity worth attributing logs to.
        const isGuestOnly =
            actor.roles.length > 0 && actor.roles.every((r) => r === RoleEnum.GUEST);
        if (actor.id && actor.roles.length > 0 && !isGuestOnly) {
            // Better Auth's session object exposes `id` directly (see
            // `c.set('session', sessionData.session)` in middlewares/auth.ts),
            // not nested under a `.session` key. Guest/unauthenticated requests
            // never reach this branch, so `session` is only read once we
            // already know a real user is attached.
            const session = c.get('session');
            setRequestContextActor({
                userId: actor.id,
                roles: actor.roles,
                ...(session?.id === undefined ? {} : { sessionId: session.id })
            });
        }

        await next();
    };
};

/**
 * Get actor from context.
 *
 * Retrieves the actor that was injected by actorMiddleware.
 * Throws if actor is not available (should never happen if middleware is configured).
 *
 * @param c - Hono context
 * @returns Actor object
 * @throws HTTPException if actor is not in context
 */
export const getActorFromContext = (c: Parameters<MiddlewareHandler>[0]): Actor => {
    const actor = c.get('actor');

    if (!actor) {
        apiLogger.error('Actor not found in context - actorMiddleware may not be running');
        throw new HTTPException(500, {
            message: 'Internal server error: Actor not available'
        });
    }

    return actor;
};
