import type { OpenAPIHono, RouteConfig, RouteHandler } from '@hono/zod-openapi';
import type { AuthSurface } from '@repo/config';
import type { SelectIntegrationClient } from '@repo/db';
import type { AccommodationFamily, BusinessLine, RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import type { MiddlewareHandler, Schema } from 'hono';
import type { ActAsContext } from './types/act-as';
import type { ApiLogger } from './utils/logger';

/**
 * Better Auth session data set on context by auth middleware.
 * Represents the active session for the current request.
 */
export interface AuthSession {
    id: string;
    userId: string;
    expiresAt: Date;
    token: string;
    createdAt: Date;
    updatedAt: Date;
    ipAddress: string | null;
    userAgent: string | null;
    impersonatedBy?: string | null;
    twoFactorVerified?: boolean | null;
}

/**
 * Better Auth user data set on context by auth middleware.
 * Includes base fields and admin plugin fields (role, banned, etc.).
 */
export interface AuthUser {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    image: string | null;
    createdAt: Date;
    updatedAt: Date;
    /**
     * HOS-296 — there is deliberately NO `role` here.
     *
     * The Better Auth admin plugin still declares a `role` field on its user
     * model, but `users.role` was dropped, so the value is always `undefined`
     * on the session user. Keeping it in this mirror would be the exact
     * silent-`undefined` failure the spec calls the worst kind: it compiles,
     * it never throws, and every read is quietly empty. The role set is
     * resolved from `user_role` in `actorMiddleware` and lives on
     * `Actor.roles`.
     */
    banned: boolean | null;
    banReason: string | null;
    banExpires: Date | null;
    /**
     * Mirrors `users.must_change_password`, exposed by Better Auth as an
     * `additionalField` (see `lib/auth.ts`). `true` for venue/experience owner accounts
     * provisioned with a server-generated password (SPEC-239 T-041).
     *
     * Declared here — rather than being cast at each read site — because
     * `actorMiddleware` now forwards it onto `Actor.mustChangePassword` so
     * `/auth/me` carries it (HOS-296). Nullable/optional because the column is
     * nullable and the mock-auth path fabricates a user without it.
     */
    mustChangePassword?: boolean | null;
}

/**
 * OAuth grant behind an MCP request, set by `mcpAuthMiddleware`
 * (`middlewares/mcp-auth.ts`, HOS-2184) after the bearer access token is
 * verified. Only present on `/mcp` requests.
 */
export interface McpAuthContext {
    /** Token subject: the Hospeda user the AI client acts for. */
    readonly userId: string;
    /** OAuth `client_id` of the AI client (a CIMD URL or a DCR id). */
    readonly clientId: string;
    /** Registered client name, when the client row carries one. */
    readonly clientName: string | null;
    /** Scopes granted to the access token (`scope` claim, split on spaces). */
    readonly scopes: readonly string[];
}

export interface AppBindings {
    // Plan capabilities and limits are read from the effective set by utils/listing-access/user-gate.ts, not from context.
    Variables: {
        logger: ApiLogger;
        actor: Actor;
        /**
         * The outbound integration client a machine call authenticated as
         * (`integrationClientAuth`, HOS-2780). Only set on `/api/v1/integrations/*`.
         */
        integrationClient?: SelectIntegrationClient;
        /** `true` when `opsTokenAuth` authenticated the request (HOS-4504). Cron routes only. */
        opsToken?: boolean;
        /** Subject and completed authorization steps for route audit records. */
        listingAccess?: {
            subjectId: string | null;
            evaluatedSteps: readonly (3 | '4b' | 4 | 5 | 6 | 7)[];
            businessLines: readonly BusinessLine[];
            /** The family of an accommodation (HOS-55). */
            family?: AccommodationFamily;
            /**
             * The administrative action step 3 permitted, when it is one whose
             * scope `runListingContentCall` can open (ACC:15, ACC:27). `null`
             * when no administrative action ran or it is not a content action.
             */
            administrativeAction?: 'ACC_15' | 'ACC_27' | null;
        };
        /**
         * Which app's Better Auth session `authMiddleware` read for this
         * request (HOS-2766 §6.6). For logs and tests.
         */
        authSurface?: AuthSurface;
        /**
         * Set only when the session belongs to an operator inside a customer's account
         * (HOS-354). `actor` is still the customer; this is who is really at the keyboard.
         */
        actAs?: ActAsContext;
        /** Better Auth session for the current request */
        session?: AuthSession;
        /** Better Auth user for the current request */
        user?: AuthUser;
        /**
         * @internal TEST-ONLY (HOS-296).
         *
         * Roles fabricated by the mock-auth middleware when
         * `HOSPEDA_DISABLE_AUTH=true` in a test run. That middleware invents a
         * user that exists in NO database, so `actorMiddleware` cannot resolve
         * its hats from `user_role` — the query would either fail (no DB in a
         * unit test) or, worse, return the hats of some unrelated real row.
         * When present, `actorMiddleware` uses this instead of querying.
         *
         * NEVER set outside the mock-auth path: the guard that makes it safe
         * is that only that path writes it, and it only exists when
         * `NODE_ENV=test` + `HOSPEDA_DISABLE_AUTH=true` + `CI!=='true'`.
         */
        mockUserRoles?: readonly RoleEnum[];
        /** OAuth grant of an MCP request. Set only by `mcpAuthMiddleware`. */
        mcpAuth?: McpAuthContext;
    };
}

// biome-ignore lint/complexity/noBannedTypes: empty object {} is required as the default generic parameter for OpenAPIHono Schema
export type AppOpenAPI<S extends Schema = {}> = OpenAPIHono<AppBindings, S>;

export type AppRouteHandler<R extends RouteConfig> = RouteHandler<R, AppBindings>;

export type AppMiddleware = MiddlewareHandler<AppBindings>;
