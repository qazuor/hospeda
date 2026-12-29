/**
 * Permission check of the admin conversation changes, before their audit (HOS-3790).
 *
 * These routes used to check the permission inside the handler. The audit register writes
 * its intent before the handler, so any account with a session could have filled it with
 * attempts. This check runs first: who holds none of the permissions gets the same 403 as
 * always and leaves no row.
 *
 * It does NOT describe itself as a route gate (`route-gate-descriptor.ts`): these routes do
 * not require the admin tier, and saying so would be false. It carries its own mark, which
 * the audit guard reads to tell that the permission is checked before the audit.
 *
 * @module middlewares/require-conversation-permission
 */

import { type PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Context, MiddlewareHandler } from 'hono';
import { getActorFromContext } from '../utils/actor';
import { createErrorResponse } from '../utils/response-helpers';

const PRECHECK_KEY = Symbol.for('hospeda.api.permissionPrecheck');

/**
 * Builds the check.
 *
 * @param input.anyOf - Holding one of them is enough to go on. A function when they depend on
 *   what the request asks for.
 * @param input.message - Message of the 403, or how to choose it.
 * @returns The middleware, to mount right before `adminMutationAudit`.
 */
export const requireConversationPermission = ({
    anyOf,
    message
}: {
    readonly anyOf:
        | readonly PermissionEnum[]
        | ((c: Context) => Promise<readonly PermissionEnum[]>);
    readonly message: string | ((c: Context) => Promise<string>);
}): MiddlewareHandler => {
    const middleware: MiddlewareHandler = async (c, next) => {
        const { permissions } = getActorFromContext(c);
        const accepted = typeof anyOf === 'function' ? await anyOf(c) : anyOf;
        if (accepted.some((permission) => permissions.includes(permission))) {
            await next();
            return;
        }
        return createErrorResponse(
            {
                code: ServiceErrorCode.FORBIDDEN,
                message: typeof message === 'string' ? message : await message(c)
            },
            c,
            403
        );
    };
    Object.defineProperty(middleware, PRECHECK_KEY, { value: true });
    return middleware;
};

/**
 * Whether a registered handler is this permission check.
 *
 * @param input.handler - Any registered handler.
 * @returns `true` when it is.
 */
export const isPermissionPrecheck = ({ handler }: { readonly handler: unknown }): boolean =>
    typeof handler === 'function' && Reflect.get(handler, PRECHECK_KEY) === true;
