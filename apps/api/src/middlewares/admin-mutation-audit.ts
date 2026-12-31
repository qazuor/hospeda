/**
 * Records every change made from the admin panel: who, entity, action, id, the NAMES of the
 * fields sent and how it ended (HOS-3792). Never a value, old or new.
 *
 * `createAdminRoute` mounts it right after the permission gate for every route that
 * modifies, so the author of a route has nothing to remember. A 401 or 403 of that gate goes
 * to the security log instead and leaves no row here.
 *
 * The routes that already call `auditLog(` keep doing it: that tells the business detail,
 * this tells who did what.
 *
 * Two rows per change (HOS-3785), because the table is append-only:
 *
 * - the INTENT, before the handler and with no status. If it cannot be written the handler
 *   does not run and the answer is 503: a change nobody can account for is worse than one
 *   the operator has to retry;
 * - the RESULT, after the handler, with the status and `intent_id`. If only this one fails,
 *   or the process dies in between, the answer does not change and the intent stays alone:
 *   somebody tried it and we do not know how it ended ("Sin confirmar").
 *
 * @module middlewares/admin-mutation-audit
 */

import { ServiceErrorCode } from '@repo/schemas';
import * as Sentry from '@sentry/node';
import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import { describeErrorSafely } from '../utils/describe-error-safely';
import { apiLogger } from '../utils/logger';
import { createErrorResponse } from '../utils/response-helpers';
import type { z } from '../utils/zod';
import { findAdminAuditExemption } from './admin-mutation-audit.exemptions';
import {
    declaredFieldNames,
    keepDeclaredNames,
    readSentFieldNames
} from './admin-mutation-audit.fields';
import { deriveAdminAuditIdentity } from './admin-mutation-audit.identity';
import { type AdminMutationRecord, recordAdminMutation } from './admin-mutation-audit.store';

/** Registry key: `Symbol.for` so a re-imported module reads the same key. */
const DESCRIPTOR_KEY = Symbol.for('hospeda.api.adminMutationAudit');

/** `error.reason` of a change refused because it could not be recorded. */
export const ADMIN_AUDIT_UNAVAILABLE_REASON = 'ADMIN_AUDIT_UNAVAILABLE';

const WRITE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Width of the `target_id` column. */
const MAX_TARGET_LENGTH = 255;

/** What a route declares when its method and pattern say it wrong. */
export interface AdminMutationAuditDeclaration {
    /** Kind of resource. Default: first fixed segment of the pattern. */
    readonly entity?: string;
    /** What it does. Default: last fixed segment after a parameter, or the method's verb. */
    readonly action?: string;
    /** Path parameter that names the resource. Default: `id`, then the first UUID. */
    readonly targetParam?: string;
    /**
     * Columns the route can change, when what was sent does not say it (HOS-4166): a control
     * field is sent and never written, and some changes have no body. With this list the
     * result starts with no fields, and only {@link setAuditChangedFields} adds them, from
     * this list and no other. The intent still says what was sent.
     */
    readonly effectiveFields?: readonly string[];
}

/** What the middleware declares about itself, for the static guard (HOS-3786). */
export interface AdminMutationAuditDescriptor {
    readonly audit: AdminMutationAuditDeclaration;
    /** It writes the intent before the handler, and refuses the change when it cannot. */
    readonly recordsIntent: true;
}

/** Names a handler reported as really changed, by request. */
const reportedFields = new WeakMap<Context, readonly string[]>();
const revokedSessionCounts = new WeakMap<Context, number>();

/** Reports the number revoked without recording any session identifier. */
export const setAuditRevokedSessionCount = ({
    c,
    revokedCount
}: {
    readonly c: Context;
    readonly revokedCount: number;
}): void => {
    revokedSessionCounts.set(c, revokedCount);
};

/**
 * Lets a handler that knows what really changed shorten the list of a form that sends the
 * whole record. Only names the route's schema declares are kept, or those of
 * `effectiveFields` when the route has them: call it then after a write that did change them.
 *
 * @param c - Request context.
 * @param names - Names of the fields that changed. Never values.
 */
export const setAuditChangedFields = (c: Context, names: readonly string[]): void => {
    reportedFields.set(c, names);
};

/**
 * Reads the descriptor of the middleware.
 *
 * @param input.handler - Any registered handler.
 * @returns The descriptor, or `undefined` when the handler is not this middleware.
 */
export const readAdminMutationAuditDescriptor = ({
    handler
}: {
    readonly handler: unknown;
}): AdminMutationAuditDescriptor | undefined =>
    typeof handler === 'function' ? Reflect.get(handler, DESCRIPTOR_KEY) : undefined;

/** Tells the operators, with the route and the action and none of what was sent. */
const reportFailure = ({
    step,
    error,
    record
}: {
    readonly step: 'intent' | 'result';
    readonly error: unknown;
    readonly record: AdminMutationRecord;
}): void => {
    const context = {
        step,
        route: `${record.method} ${record.routePath}`,
        entity: record.entity,
        action: record.action,
        // Never the original error: a failed insert quotes its parameters.
        cause: describeErrorSafely(error)
    };
    apiLogger.error(context, '[admin-mutation-audit] Could not record a change');
    Sentry.captureException(new Error('Could not record an admin change'), {
        tags: { module: 'admin-mutation-audit' },
        extra: context
    });
};

const resolveTargetId = ({
    c,
    targetParam
}: {
    readonly c: Context;
    readonly targetParam: string | undefined;
}): string | null => {
    const target =
        (targetParam && c.req.param(targetParam)) ||
        c.req.param('id') ||
        UUID.exec(c.req.path)?.[0];
    return target ? target.slice(0, MAX_TARGET_LENGTH) : null;
};

/**
 * Creates the middleware. Mount it after the permission gate.
 *
 * It skips the exempt reads (`admin-mutation-audit.exemptions.ts`) and, on a router-level
 * `use('*')`, every other read and the requests no route answers.
 *
 * @param input.audit - Names to use instead of the derived ones.
 * @param input.requestBody - Schema of the body. Only the names it declares are recorded: in
 *   a body with free keys the key itself can be a datum.
 * @returns The Hono middleware.
 */
export const adminMutationAudit = ({
    audit = {},
    requestBody
}: {
    readonly audit?: AdminMutationAuditDeclaration;
    readonly requestBody?: z.ZodTypeAny;
} = {}): MiddlewareHandler => {
    let declared: ReadonlySet<string> | undefined;
    const effective = audit.effectiveFields && new Set(audit.effectiveFields);

    const middleware: MiddlewareHandler = async (c, next) => {
        const method = c.req.method.toUpperCase();
        const routePath = matchedRoutes(c).find((route) => route.method !== 'ALL')?.path;
        if (
            !WRITE_METHODS.has(method) ||
            routePath === undefined ||
            findAdminAuditExemption({ method, routePath })
        ) {
            await next();
            return;
        }

        declared ??= declaredFieldNames({ schema: requestBody });
        const identity = deriveAdminAuditIdentity({ method, routePath });
        const intent: AdminMutationRecord = {
            actorId: c.get('actor')?.id ?? null,
            entity: audit.entity ?? identity.entity,
            action: audit.action ?? identity.action,
            targetId: resolveTargetId({ c, targetParam: audit.targetParam }),
            changedFields: await readSentFieldNames({ c, declared }),
            method,
            routePath,
            statusCode: null
        };

        let intentId: string;
        try {
            intentId = (await recordAdminMutation(intent)).id;
        } catch (error) {
            reportFailure({ step: 'intent', error, record: intent });
            return createErrorResponse(
                {
                    code: ServiceErrorCode.SERVICE_UNAVAILABLE,
                    message: 'The action could not be recorded, so it was not done. Try again.',
                    reason: ADMIN_AUDIT_UNAVAILABLE_REASON
                },
                c,
                503
            );
        }

        await next();

        const reported = reportedFields.get(c) ?? (effective && []);
        const revokedCount = revokedSessionCounts.get(c);
        const record: AdminMutationRecord = {
            ...intent,
            ...(reported && {
                changedFields: keepDeclaredNames({
                    names: reported,
                    declared: effective ?? declared
                })
            }),
            ...(revokedCount === undefined ? {} : { revokedCount }),
            statusCode: c.res.status,
            intentId
        };
        try {
            await recordAdminMutation(record);
        } catch (error) {
            reportFailure({ step: 'result', error, record });
        }
    };

    const descriptor: AdminMutationAuditDescriptor = Object.freeze({
        audit,
        recordsIntent: true
    });
    Object.defineProperty(middleware, DESCRIPTOR_KEY, { value: descriptor });
    return middleware;
};
