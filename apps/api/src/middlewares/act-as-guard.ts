/**
 * Central guard for requests made inside a customer's account (HOS-354 §6.4).
 *
 * It is mounted once, right after the actor exists, and not inside the route factories:
 * a raw router, a public write or a route added tomorrow must be refused too. The class
 * comes from the matched route (`act-as-class.ts`) and everything undeclared is `DENY`.
 *
 * Order in the error contract: step 2, "account state", next to the sandbox guard. The
 * answer depends only on the session mode and the route, so it discloses nothing.
 *
 * Reads are allowed unless the route declares `DENY` (a GET with effects, such as the
 * calendar OAuth return), with two exceptions: Better Auth, where only reading the
 * session and signing out are served, and the admin tier, which is refused whole.
 *
 * @module middlewares/act-as-guard
 */

import { WEB_AUTH_BASE_PATH } from '@repo/config';
import { ServiceErrorCode } from '@repo/schemas';
import { runWithDelegatedActor } from '@repo/service-core';
import type { MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import { apiLogger } from '../utils/logger';
import { redactSecretPaths } from '../utils/redact-secret-path';
import { type ActAsClass, readActAsClass } from './act-as-class';

/** Header the web sends after the operator confirmed the dialog. */
export const ACT_AS_CONFIRM_HEADER = 'X-Act-As-Confirm';

/** `error.reason` of a refused operation. */
export const ACT_AS_FORBIDDEN_REASON = 'ACT_AS_FORBIDDEN';

/** `error.reason` of an operation that still needs the confirmation header. */
export const ACT_AS_CONFIRMATION_REQUIRED_REASON = 'ACT_AS_CONFIRMATION_REQUIRED';

/** `error.reason` of publishing or answering somebody from an account nobody claimed. */
export const ACCOUNT_UNCLAIMED_REASON = 'ACCOUNT_UNCLAIMED';

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);
const ADMIN_PREFIX = '/api/v1/admin';

/** The only Better Auth endpoints served in this mode. */
const AUTH_ALLOWED: ReadonlySet<string> = new Set([
    `GET ${WEB_AUTH_BASE_PATH}/get-session`,
    `POST ${WEB_AUTH_BASE_PATH}/sign-out`
]);

const isUnder = (path: string, prefix: string): boolean =>
    path === prefix || path.startsWith(`${prefix}/`);

/**
 * Class that applies to one request.
 *
 * @param input.method - Request method.
 * @param input.path - Request path.
 * @param input.handlers - Handlers of the matched routes, in execution order.
 * @returns The class to enforce.
 */
export const resolveActAsClass = ({
    method,
    path,
    handlers
}: {
    readonly method: string;
    readonly path: string;
    readonly handlers: readonly unknown[];
}): ActAsClass => {
    const verb = method.toUpperCase();
    const cleanPath = path.replace(/\/+$/, '') || '/';
    if (isUnder(cleanPath, WEB_AUTH_BASE_PATH)) {
        return AUTH_ALLOWED.has(`${verb} ${cleanPath}`) ? 'ALLOW' : 'DENY';
    }
    if (isUnder(cleanPath, ADMIN_PREFIX)) return 'DENY';
    for (const handler of handlers) {
        const declared = readActAsClass({ handler });
        if (declared) return declared;
    }
    return SAFE_METHODS.has(verb) ? 'ALLOW' : 'DENY';
};

/**
 * Creates the guard. Mount it globally, after `actorMiddleware`.
 *
 * @returns The Hono middleware.
 */
export const actAsGuard = (): MiddlewareHandler => {
    return async (c, next) => {
        const access = c.get('actAs');
        if (!access) {
            await next();
            return;
        }
        const actAs = resolveActAsClass({
            method: c.req.method,
            path: c.req.path,
            handlers: matchedRoutes(c).map((route) => route.handler)
        });
        // The registers name the operator, not the customer, for whatever runs below.
        const proceed = (): Promise<void> =>
            runWithDelegatedActor({
                delegatedActor: {
                    operatorId: access.operatorId,
                    subjectId: access.subjectId
                },
                run: next
            });
        if (actAs === 'ALLOW') {
            await proceed();
            return;
        }
        // What reaches the public or a third party waits until the customer claims (§6.7).
        if (actAs === 'CONFIRM' && access.unclaimed) {
            return c.json(
                {
                    success: false,
                    error: {
                        code: ServiceErrorCode.FORBIDDEN,
                        reason: ACCOUNT_UNCLAIMED_REASON,
                        message: 'The customer has to claim the account first.'
                    }
                },
                403
            );
        }
        if (actAs === 'CONFIRM') {
            if (c.req.header(ACT_AS_CONFIRM_HEADER) === 'true') {
                await proceed();
                return;
            }
            return c.json(
                {
                    success: false,
                    error: {
                        code: 'CONFLICT',
                        reason: ACT_AS_CONFIRMATION_REQUIRED_REASON,
                        message: 'This action needs an explicit confirmation in this mode.'
                    }
                },
                409
            );
        }
        apiLogger.warn(
            {
                accessSessionId: access.accessSessionId,
                method: c.req.method,
                path: redactSecretPaths({ value: c.req.path })
            },
            '[act-as] Refusing an operation inside a customer account'
        );
        return c.json(
            {
                success: false,
                error: {
                    code: ServiceErrorCode.FORBIDDEN,
                    reason: ACT_AS_FORBIDDEN_REASON,
                    message: 'This action is not available while you are in another account.'
                }
            },
            403
        );
    };
};
