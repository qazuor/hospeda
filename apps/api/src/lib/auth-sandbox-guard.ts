/**
 * @file auth-sandbox-guard.ts
 * @description Defense in depth for sandbox (demo) accounts INSIDE Better Auth
 * (HOS-2184, `users.is_sandbox_account`).
 *
 * The authoritative refusal is the global HTTP guard
 * (`middlewares/sandbox-account-guard.ts`), which runs on the actor the auth
 * middleware built. That middleware swallows a `getSession` failure and
 * continues as a guest (`middlewares/auth.ts`), while `betterAuthHandler`
 * resolves the session again on its own. So a transient failure in the first
 * lookup would let a sandbox session reach Better Auth's account mutations
 * (`/update-user`, `/change-email`, `/change-password`, `/delete-user`, ...)
 * with the HTTP guard seeing a guest.
 *
 * This plugin closes that gap with a `hooks.before` on EVERY Better Auth
 * endpoint: for a state-changing request (any method outside GET, HEAD and
 * OPTIONS) whose session user is a sandbox account, it throws 403
 * `SANDBOX_ACCOUNT_READ_ONLY` unless the path is in the same allowlist the
 * HTTP guard uses ({@link isAllowedForSandboxActor}). The flag is read from
 * the database on each such request (the session object may come from the
 * 5-minute cookie cache), and an unreadable flag answers 503: fail closed.
 *
 * Not affected: requests without a session (sign-in, sign-up, the OAuth
 * machine endpoints called by the assistant backend), safe methods, and
 * server-side `auth.api.*` calls our own code makes (no incoming request;
 * those already passed the HTTP guard).
 */

import { ServiceErrorCode } from '@repo/schemas';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import {
    isAllowedForSandboxActor,
    SANDBOX_ACCOUNT_READ_ONLY_MESSAGE
} from '../middlewares/sandbox-account-guard';
import { apiLogger } from '../utils/logger';

/** Reads `users.is_sandbox_account`; throws when it cannot answer. */
export type ReadSandboxFlag = (input: { readonly userId: string }) => Promise<boolean>;

/** Arguments for {@link createSandboxAccountAuthGuard}. RO-RO. */
export interface CreateSandboxAccountAuthGuardArgs {
    /** The flag reader (production: `readSandboxAccountFlag`). */
    readonly readSandboxFlag: ReadSandboxFlag;
    /**
     * Mount path of the Better Auth instance this plugin guards
     * (`WEB_AUTH_BASE_PATH` or `ADMIN_AUTH_BASE_PATH`). The hook only sees the
     * path relative to it, and the HTTP allowlist is written in absolute paths.
     */
    readonly basePath: string;
}

/** Methods that never change state. */
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Builds the Better Auth plugin that refuses a sandbox session's account
 * mutations outside the allowlist.
 *
 * @param args - The flag reader and the instance's base path
 * @returns The plugin
 */
export function createSandboxAccountAuthGuard({
    readSandboxFlag,
    basePath
}: CreateSandboxAccountAuthGuardArgs): BetterAuthPlugin {
    return {
        id: 'hospeda-sandbox-account-guard',
        hooks: {
            before: [
                {
                    matcher: () => true,
                    handler: createAuthMiddleware(async (ctx) => {
                        const method = ctx.request?.method?.toUpperCase();
                        if (method === undefined || SAFE_METHODS.has(method)) {
                            return; // a server-side call, or a read
                        }
                        const path = `${basePath}${ctx.path}`;
                        if (isAllowedForSandboxActor({ method, path })) {
                            return;
                        }
                        const session = await getSessionFromCtx(ctx);
                        const userId = session?.user?.id;
                        if (!userId) {
                            return; // no account to protect; the endpoint decides
                        }
                        let isSandbox: boolean;
                        try {
                            isSandbox = await readSandboxFlag({ userId });
                        } catch (error) {
                            apiLogger.error(
                                {
                                    userId,
                                    path,
                                    error: error instanceof Error ? error.message : String(error)
                                },
                                '[sandbox-account] Better Auth guard could not read the flag; refusing'
                            );
                            throw new APIError('SERVICE_UNAVAILABLE', {
                                message: 'Service temporarily unavailable'
                            });
                        }
                        if (!isSandbox) {
                            return;
                        }
                        apiLogger.warn(
                            { userId, method, path },
                            '[sandbox-account] Better Auth refused a write from a sandbox account'
                        );
                        throw new APIError('FORBIDDEN', {
                            code: ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY,
                            message: SANDBOX_ACCOUNT_READ_ONLY_MESSAGE
                        });
                    })
                }
            ]
        }
    };
}
