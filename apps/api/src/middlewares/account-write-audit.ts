/**
 * Records every protected write of the web: who did it, in which account, on which route
 * and which fields it sent (HOS-354 §6.5).
 *
 * Two regimes:
 *
 * - The owner's own write is recorded after it ran and never delays or breaks it.
 * - A write inside a customer's account is recorded BEFORE it runs. If that insert
 *   fails the write does not happen (503), because an operation nobody can account for
 *   is worse than one the operator has to retry. The result is stamped afterwards.
 *
 * Only field NAMES leave the body. `auditMiddleware` is not reused because it stores it.
 *
 * Mount it right after `actAsGuard`, so a refused operation leaves no row.
 *
 * @module middlewares/account-write-audit
 */

import { ServiceErrorCode } from '@repo/schemas';
import type { AccountWrite, AccountWriteAuditService } from '@repo/service-core';
import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import { isGuestActor } from '../utils/actor';
import { apiLogger } from '../utils/logger';
import { redactSecretPaths } from '../utils/redact-secret-path';

const PROTECTED_PREFIX = '/api/v1/protected/';
const WRITE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Reads that travel as POST only to carry a long input. They change nothing. */
const READS_SENT_AS_POST: readonly RegExp[] = [
    /^\/api\/v1\/protected\/(accommodations|venues|experiences)\/compare\/?$/,
    /^\/api\/v1\/protected\/user-bookmarks\/check-bulk\/?$/
];

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

let service: Promise<AccountWriteAuditService> | null = null;

/** Lazy so that importing the app does not build a DB-bound service. */
const getService = (): Promise<AccountWriteAuditService> => {
    service ??= import('@repo/service-core').then(
        ({ AccountWriteAuditService: Service }) => new Service({ logger: apiLogger })
    );
    return service;
};

/** Whether the request is a write this register covers. */
export const isAccountWrite = ({
    method,
    path
}: {
    readonly method: string;
    readonly path: string;
}): boolean =>
    WRITE_METHODS.has(method.toUpperCase()) &&
    path.startsWith(PROTECTED_PREFIX) &&
    !READS_SENT_AS_POST.some((pattern) => pattern.test(path));

/**
 * Top-level names of a JSON body. Hono caches the parsed body, so reading it here does
 * not take it away from the route. Anything that is not a JSON object has no names.
 */
const readFieldNames = async (c: Context): Promise<readonly string[]> => {
    if (!c.req.header('content-type')?.includes('application/json')) return [];
    try {
        const body: unknown = await c.req.json();
        return body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : [];
    } catch {
        return [];
    }
};

const describeWrite = async (
    c: Context
): Promise<Pick<AccountWrite, 'method' | 'path' | 'route' | 'targetId' | 'fields'>> => {
    const targetId = UUID.exec(c.req.path)?.[0];
    const route = matchedRoutes(c).find((matched) => matched.method !== 'ALL')?.path;
    return {
        method: c.req.method,
        path: redactSecretPaths({ value: c.req.path }),
        route: route ?? 'unmatched',
        ...(targetId ? { targetId } : {}),
        fields: await readFieldNames(c)
    };
};

const reportFailure = (error: unknown, step: string): void => {
    apiLogger.error(
        { step, error: error instanceof Error ? error.message : String(error) },
        '[account-write-audit] Could not record a write'
    );
};

/**
 * Creates the middleware.
 *
 * @returns The Hono middleware.
 */
export const accountWriteAudit = (): MiddlewareHandler => {
    return async (c, next) => {
        const actor = c.get('actor');
        if (
            !actor ||
            isGuestActor(actor) ||
            !isAccountWrite({ method: c.req.method, path: c.req.path })
        ) {
            await next();
            return;
        }

        const access = c.get('actAs');
        if (!access) {
            await next();
            const statusCode = c.res.status;
            void (async () => {
                const write = await describeWrite(c);
                await (await getService()).record({
                    ...write,
                    actorId: actor.id,
                    subjectId: actor.id,
                    statusCode
                });
            })().catch((error: unknown) => reportFailure(error, 'owner'));
            return;
        }

        let entryId: string;
        try {
            const { id } = await (await getService()).record({
                ...(await describeWrite(c)),
                actorId: access.operatorId,
                subjectId: access.subjectId,
                accessSessionId: access.accessSessionId
            });
            entryId = id;
        } catch (error) {
            reportFailure(error, 'before');
            return c.json(
                {
                    success: false,
                    error: {
                        code: ServiceErrorCode.SERVICE_UNAVAILABLE,
                        message: 'The action could not be recorded, so it was not done.'
                    }
                },
                503
            );
        }
        await next();
        try {
            await (await getService()).finish({ id: entryId, statusCode: c.res.status });
        } catch (error) {
            reportFailure(error, 'result');
        }
    };
};
