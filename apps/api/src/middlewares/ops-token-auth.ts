/**
 * Service-token authentication for the admin cron endpoints (HOS-4504).
 *
 * Lets `hops cron-list` / `hops cron-trigger` call `/api/v1/admin/cron/*` with
 * `Authorization: Bearer <HOSPEDA_OPS_API_TOKEN>` instead of an admin session.
 *
 * SCOPE IS DECIDED BY THE MOUNT: this middleware checks no path. It is mounted
 * inside the cron router and must not be mounted anywhere else
 * (`test/static-guards/ops-token-auth-scope.guard.test.ts` enforces it).
 *
 * The token is never logged.
 *
 * @module middlewares/ops-token-auth
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import type { MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { readBearerToken } from '../lib/mcp/bearer-token';
import type { AppBindings } from '../types';
import { AuditEventType, auditLog } from '../utils/audit-logger';
import { env } from '../utils/env';

/** Id of the actor a valid ops token resolves to. It is no row in `users`. */
export const OPS_TOKEN_ACTOR_ID = '00000000-0000-4000-8000-000000004504';

/** Value recorded in `cron_runs.details.triggeredBy` for a run the token started. */
export const OPS_TOKEN_TRIGGER = 'ops-token';

/**
 * Builds the ops actor: admin API access plus the one permission the cron
 * routes demand. `_isSystemActor` stays false because `authorizationMiddleware`
 * refuses internal system actors on HTTP (same as `integrationClientAuth`).
 */
const createOpsTokenActor = (): Actor => ({
    id: OPS_TOKEN_ACTOR_ID,
    name: 'Ops token',
    roles: [RoleEnum.SYSTEM],
    permissions: [PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.SYSTEM_MAINTENANCE_MODE],
    _isSystemActor: false
});

/** Constant-time equality over fixed-length digests, so the length does not leak either. */
const sameToken = (input: { readonly provided: string; readonly expected: string }): boolean =>
    timingSafeEqual(
        createHash('sha256').update(input.provided).digest(),
        createHash('sha256').update(input.expected).digest()
    );

/**
 * Creates the ops-token middleware.
 *
 * - No token configured, or no bearer header: the session flow is untouched.
 * - The bearer matches: the ops actor replaces whatever actor was resolved.
 * - The bearer does not match: 401, even when a valid session came along.
 *
 * @returns The Hono middleware.
 * @throws {HTTPException} 401 when a bearer is sent and it is not the token.
 */
export const opsTokenAuth = (): MiddlewareHandler<AppBindings> => {
    return async (c, next) => {
        const expected = env.HOSPEDA_OPS_API_TOKEN;
        const provided = readBearerToken({ authorization: c.req.header('authorization') });

        if (!expected || provided === null) {
            await next();
            return;
        }

        if (!sameToken({ provided, expected })) {
            auditLog({
                auditEvent: AuditEventType.ACCESS_DENIED,
                actorId: 'anonymous',
                actorRole: 'guest',
                resource: c.req.path,
                method: c.req.method,
                statusCode: 401,
                reason: 'invalid_ops_token'
            });
            throw new HTTPException(401, { message: 'Invalid ops token' });
        }

        c.set('actor', createOpsTokenActor());
        c.set('opsToken', true);
        await next();
    };
};
