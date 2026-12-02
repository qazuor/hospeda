/**
 * @file sandbox-account.ts
 * @description The single read of `users.is_sandbox_account` (HOS-2184).
 *
 * A sandbox (demo) account is one whose credentials are handed to outsiders
 * (the AI-directory reviewers). It may sign in, connect an assistant and read,
 * but nothing it does may become public or reach a third party. The flag is
 * read here, and only here, by `buildActorForUser`, the one function every
 * credential path (session cookie and MCP bearer token) builds its actor with.
 *
 * ## Why it reads the database every time
 *
 * Same reason as `auth-deleted-user-guard.ts`: `session.cookieCache` can
 * rebuild the session user from a signed cookie for up to five minutes, so a
 * Better Auth `additionalField` would answer from a stale snapshot, and an
 * account flagged while a reviewer is signed in would keep writing for the
 * length of the TTL. A primary-key read per authenticated request is what the
 * role read in `actorMiddleware` already costs.
 *
 * ## Failure policy: never resolve to `false` without a row saying so
 *
 * A missing row or a database error THROWS. `buildActorForUser` answers that
 * with the same 503 as a failed role read, so an outage cannot turn a sandbox
 * account into a writable one.
 */

import { eq, getDb, users } from '@repo/db';
import type { Actor } from '@repo/service-core';
import { HTTPException } from 'hono/http-exception';
import { apiLogger } from '../utils/logger';

/**
 * Reads whether an account is a sandbox account.
 *
 * @param params - Receive-object payload.
 * @param params.userId - The account id.
 * @returns The stored flag.
 * @throws Error when the row does not exist, or whatever the driver raises.
 *   Callers must fail closed.
 */
export const readSandboxAccountFlag = async (params: {
    readonly userId: string;
}): Promise<boolean> => {
    // Resolved inside the function: a `@repo/db` column read at module scope
    // breaks every test that boots the app (see auth-deleted-user-guard.ts).
    const rows = await getDb()
        .select({ isSandboxAccount: users.isSandboxAccount })
        .from(users)
        .where(eq(users.id, params.userId))
        .limit(1);

    const row = rows[0];
    if (!row) {
        throw new Error(`Sandbox flag unreadable: user ${params.userId} has no row`);
    }
    return row.isSandboxAccount === true;
};

/**
 * Reads the sandbox flag for the actor being built, with the same fail-loud
 * policy as the role read in `actorMiddleware` (`resolveHeldRoles`): a flag
 * that cannot be read never degrades to "not a sandbox", because that would
 * make a read-only demo account writable for the length of an outage.
 *
 * @param params - Receive-object payload.
 * @param params.userId - Authenticated user id.
 * @returns The stored flag.
 * @throws {HTTPException} 503 when the flag cannot be read.
 */
export const resolveSandboxAccountFlag = async (params: {
    readonly userId: string;
}): Promise<boolean> => {
    try {
        return await readSandboxAccountFlag({ userId: params.userId });
    } catch (error) {
        apiLogger.error(
            `Failed to read the sandbox flag for user ${params.userId}: ${
                error instanceof Error ? error.message : String(error)
            }. Refusing to assume a writable account.`
        );
        throw new HTTPException(503, { message: 'Service temporarily unavailable' });
    }
};

/**
 * Whether an actor is a sandbox account. Only an explicit `true` counts: the
 * guest and system actors carry no flag, and a real user's actor always
 * carries the boolean read by {@link readSandboxAccountFlag}.
 *
 * @param params - Receive-object payload.
 * @param params.actor - The resolved actor, or nothing.
 * @returns `true` for a sandbox account.
 */
export const isSandboxActor = (params: {
    readonly actor: Pick<Actor, 'isSandboxAccount'> | null | undefined;
}): boolean => params.actor?.isSandboxAccount === true;
