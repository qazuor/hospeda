/**
 * @file sandbox-account-guard.ts
 * @description Deny-by-default write guard for sandbox (demo) accounts
 * (HOS-2184, `users.is_sandbox_account`).
 *
 * A sandbox account's email and password are handed to outsiders (the
 * AI-directory reviewers), who can use them on the website as well as through
 * an assistant. Nothing they do may become public on hospeda.com.ar or reach a
 * real third party (hosts, guests, providers, email recipients, search
 * engines, public counters). Enumerating the dangerous routes would fail open
 * the day a new one is added, so this guard inverts it: for a sandbox actor,
 * EVERY state-changing request (any method outside {@link SANDBOX_SAFE_METHODS})
 * on ANY path answers 403 `SANDBOX_ACCOUNT_READ_ONLY`, except the exact
 * method + path pairs in {@link SANDBOX_WRITE_ALLOWLIST}. A route added
 * tomorrow is refused without anybody remembering this file
 * (`test/middlewares/sandbox-account-guard.routes.test.ts` walks the live
 * route table to prove it).
 *
 * ## Where it sits in the error contract
 *
 * Step 2, "account state" (`docs/error-contract.md`): after authentication
 * (a sandbox actor is by definition signed in, so 401 never applies to it)
 * and before route permissions, input shape and existence. The answer is the
 * same whatever the account's permissions, the body and the resource, so it
 * discloses nothing. It is mounted globally right after `actorMiddleware`
 * (`utils/create-app.ts`).
 *
 * ## What it does NOT cover, and what does
 *
 * - `/mcp`: the request carries a bearer token, not the session, so the actor
 *   here is the guest; the MCP actor is built inside `mcpAuthMiddleware`. MCP
 *   writes are gated per tool by `lib/mcp/sandbox-tool-gate.ts`. The endpoint
 *   is on the allowlist only so a browser that also sends a sandbox cookie is
 *   not refused before its token is read.
 * - Safe methods: GET, HEAD and OPTIONS are ASSUMED not to change state, and
 *   a sandbox account reads what its session allows. Known GETs that do write,
 *   and why none of them makes anything public or reaches a third party:
 *   - lazy `qr_codes` creation on first view: accommodation
 *     `routes/accommodation/protected/qrCode.ts` (and its venue/experience
 *     twins), venue `routes/venue/protected/menuQr.ts`, host-trade
 *     `routes/host-trade/protected/mine-qr.ts`. The row is a redirect slug
 *     owned by the account, not content. It redirects to the account's own
 *     listing, menu or usage page, which for a sandbox account is a draft
 *     (publication is refused twice), so the public target answers 404.
 *     Becoming an approved host-trade provider takes a POST, which is refused.
 *   - `GET /api/v1/protected/conversations/owner/:id` stamps the owner's own
 *     read receipt: internal state, not content shown to the guest.
 *   - token-bound public GETs (`/public/newsletter/verify|unsubscribe`,
 *     `/public/direct-emails/opt-out`,
 *     `/public/venue-notifications/unsubscribe|rearm`, `/public/conversations/verify/:token`)
 *     need a secret delivered by email; holding the session grants nothing.
 *     (The newsletter and venue-notice unsubscribe GETs only redirect; their
 *     POST twins perform the write and are called by the web page without
 *     credentials, so they are not sandbox-session writes.)
 *   - `GET /api/auth/oauth2/authorize` mints the OAuth code the assistant
 *     needs to connect.
 *   A future GET with a public side effect would NOT be caught here: keep
 *   writes behind non-safe methods.
 * - Publication: `listingPublicationModel.setPublicationStatus` refuses to
 *   publish a sandbox-owned listing whatever the caller, as a backstop.
 * - Better Auth: `middlewares/auth.ts` treats a failed session lookup as a
 *   guest, so this guard would see a guest; `lib/auth-sandbox-guard.ts`
 *   refuses the same writes again inside Better Auth.
 */

import { ADMIN_AUTH_BASE_PATH, WEB_AUTH_BASE_PATH } from '@repo/config';
import { ServiceErrorCode } from '@repo/schemas';
import type { MiddlewareHandler } from 'hono';
import { isSandboxActor } from '../lib/sandbox-account';
import { apiLogger } from '../utils/logger';
import { redactSecretPaths } from '../utils/redact-secret-path';

/** Methods that never change state, so a sandbox actor may always use them. */
export const SANDBOX_SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/** One state-changing request a sandbox actor may make, and why. */
export interface SandboxWriteAllowlistEntry {
    /** Uppercase HTTP method. */
    readonly method: string;
    /** Exact request path, no trailing slash. */
    readonly path: string;
    /** Why the account needs it and why it has no public or third-party effect. */
    readonly why: string;
}

/**
 * The ONLY state-changing requests a sandbox actor may make: what an account
 * needs to sign in, sign out and connect an assistant. Every entry is an
 * exact method + path pair (no prefixes, no patterns), and
 * `test/middlewares/sandbox-account-guard.routes.test.ts` freezes the list, so
 * widening it is a visible, reviewed act.
 *
 * Better Auth's account mutations (`/update-user`, `/change-email`,
 * `/change-password`, `/delete-user`, ...) are deliberately absent: a reviewer
 * must not be able to rename the account, lock the owner out, or delete it.
 */
export const SANDBOX_WRITE_ALLOWLIST: readonly SandboxWriteAllowlistEntry[] = [
    {
        method: 'POST',
        path: `${WEB_AUTH_BASE_PATH}/sign-in/email`,
        why: 'Signing in again while a sandbox session cookie is still present. Creates a session row only.'
    },
    {
        method: 'POST',
        path: `${WEB_AUTH_BASE_PATH}/sign-out`,
        why: "Better Auth's sign-out. Deletes the account's own session only."
    },
    {
        method: 'POST',
        path: `${ADMIN_AUTH_BASE_PATH}/sign-in/email`,
        why: 'Signing in to the admin panel instance (HOS-2766). Creates an admin session row only.'
    },
    {
        method: 'POST',
        path: `${ADMIN_AUTH_BASE_PATH}/sign-out`,
        why: "The admin panel instance's sign-out (HOS-2766). Deletes the account's own admin session only."
    },
    {
        method: 'POST',
        path: '/api/v1/public/auth/signout',
        why: "The API's sign-out route. Deletes the account's own session only."
    },
    {
        method: 'POST',
        path: `${WEB_AUTH_BASE_PATH}/oauth2/consent`,
        why: 'Accepting or denying the assistant on the consent page. Stores the own consent row only.'
    },
    {
        method: 'POST',
        path: `${WEB_AUTH_BASE_PATH}/oauth2/authorize`,
        why: 'Better Auth resumes the authorization INTERNALLY after an accepted consent, calling its authorize endpoint with the consent POST still attached, so the Better Auth hook sees this method and path. Mints the OAuth code for the own account only.'
    },
    {
        method: 'POST',
        path: `${WEB_AUTH_BASE_PATH}/oauth2/token`,
        why: 'OAuth code exchange and refresh. Normally sent by the assistant backend without a cookie.'
    },
    {
        method: 'POST',
        path: `${WEB_AUTH_BASE_PATH}/oauth2/register`,
        why: 'Dynamic client registration of the assistant. Normally sent without a cookie.'
    },
    {
        method: 'POST',
        path: `${WEB_AUTH_BASE_PATH}/oauth2/revoke`,
        why: 'Disconnecting the assistant. Revokes the own token only.'
    },
    {
        method: 'POST',
        path: '/mcp',
        why: 'MCP endpoint. Authenticated by bearer token; its writes are gated per tool by lib/mcp/sandbox-tool-gate.ts.'
    },
    {
        method: 'DELETE',
        path: '/mcp',
        why: 'MCP session termination. No state outside the MCP transport.'
    }
];

/** `METHOD path` keys of {@link SANDBOX_WRITE_ALLOWLIST}, for the lookup. */
const ALLOWLIST_KEYS: ReadonlySet<string> = new Set(
    SANDBOX_WRITE_ALLOWLIST.map((entry) => `${entry.method} ${entry.path}`)
);

/** Message of the refusal. English, like every API error message. */
export const SANDBOX_ACCOUNT_READ_ONLY_MESSAGE = 'This is a demo account: this action is disabled.';

/** Drops trailing slashes, keeping `/` itself. */
const normalizePath = (path: string): string => {
    const trimmed = path.replace(/\/+$/, '');
    return trimmed === '' ? '/' : trimmed;
};

/**
 * Whether a request may go on for a sandbox actor: a safe method, or an exact
 * allowlisted method + path pair.
 *
 * Exported so the route-table test can assert the decision for every
 * registered route without re-implementing it.
 *
 * @param params - Receive-object payload.
 * @param params.method - The request method.
 * @param params.path - The request path (`c.req.path`).
 * @returns `true` when the request is allowed for a sandbox actor.
 */
export const isAllowedForSandboxActor = (params: {
    readonly method: string;
    readonly path: string;
}): boolean => {
    const method = params.method.toUpperCase();
    if (SANDBOX_SAFE_METHODS.has(method)) return true;
    return ALLOWLIST_KEYS.has(`${method} ${normalizePath(params.path)}`);
};

/**
 * Creates the guard. Mount it globally, immediately after `actorMiddleware`.
 *
 * @returns The Hono middleware.
 */
export const sandboxAccountGuard = (): MiddlewareHandler => {
    return async (c, next) => {
        const actor = c.get('actor');
        if (
            !isSandboxActor({ actor }) ||
            isAllowedForSandboxActor({ method: c.req.method, path: c.req.path })
        ) {
            await next();
            return;
        }
        apiLogger.warn(
            {
                actorId: actor?.id,
                method: c.req.method,
                path: redactSecretPaths({ value: c.req.path })
            },
            '[sandbox-account] Refusing a write from a sandbox account'
        );
        return c.json(
            {
                success: false,
                error: {
                    code: ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY,
                    message: SANDBOX_ACCOUNT_READ_ONLY_MESSAGE
                }
            },
            403
        );
    };
};
