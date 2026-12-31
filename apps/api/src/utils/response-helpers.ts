/**
 * Response helpers for creating standardized API responses
 * Provides helper functions to create consistent responses across endpoints
 */

import { DbError } from '@repo/db/utils';
import {
    AI_KEY_REQUIRED_FOR_NEW_HOST_REASON,
    AI_PROVIDER_URL_NOT_ALLOWED_REASON,
    BUSINESS_LINES_INVALID_REASON,
    DIRECT_EMAIL_AUDIENCE_CHANGED_REASON,
    DUPLICATE_LOCATION_REASON,
    isVenueReservationReason,
    LOCATION_EXCEPTION_REASONS,
    MODERATION_ALREADY_RESOLVED_REASON,
    ServiceErrorCode
} from '@repo/schemas';
import type { ErrorLogLevel } from '@repo/service-core';
import { resolveErrorLogLevel } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ZodIssue, ZodTypeAny } from 'zod';
import { PARTNER_APPLICATION_WAIT_ACTIVE } from '../services/partner-application/partner-application-errors';
import { NO_SOURCE_TEXT_REASON } from '../services/translation/listing-translation-errors';
import { captureServerError } from './capture-server-error';
import {
    buildConstraintViolationResponse,
    buildUniqueViolationErrorPayload
} from './constraint-violation';
import { readEntitlementCause } from './entitlement-cause';
import { env } from './env';
import { resolveErrorCodeForStatus, resolveServiceErrorOverride } from './http-error-codes';
import { resolveHttpStatusLogLevel } from './http-status-log-level';
import { apiLogger } from './logger';
import { redactSecretPaths } from './redact-secret-path';
import { RefinedBodyValidationError } from './refined-body';
import { maskServerErrorPayload } from './server-error-masking';

/**
 * Interface for pagination metadata
 * Uses pageSize for consistency with standard pagination patterns
 * Includes hasNextPage and hasPreviousPage for enhanced navigation
 */
export interface PaginationMetadata {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
}

/**
 * Interface for paginated result structure
 */
export interface PaginatedResult {
    items: unknown[];
    pagination: PaginationMetadata;
}

/**
 * Interface for API response structure
 */
export interface ApiResponse<T = unknown> {
    success: true;
    data: T;
    metadata: {
        timestamp: string;
        requestId: string;
        total?: number;
        count?: number;
    };
}

/**
 * Interface for error response structure
 */
export interface ErrorResponse {
    success: false;
    error: {
        code: string;
        message: string;
        details?: unknown;
        /** Optional machine-readable reason identifier. Emitted unconditionally. */
        reason?: string;
    };
    metadata: {
        timestamp: string;
        requestId: string;
    };
}

/**
 * Asserts that `schema` is a concrete, non-permissive Zod schema suitable for
 * use as a public `responseSchema`.
 *
 * Permissive/passthrough schemas are rejected because they would silently pass
 * internal or admin-only fields to public callers, defeating the purpose of the
 * response-contract enforcement introduced by SPEC-062 and SPEC-210.
 *
 * Checked at the **top level only** — nested `z.record()` inside a `z.object()`
 * field (e.g. the `limits` field in `billing/public/listPlans.ts`) is valid and
 * intentional; only a top-level `z.record()` as the response schema itself is
 * rejected.
 *
 * Rejected top-level schema types:
 * - `z.any()` — ZodAny
 * - `z.unknown()` — ZodUnknown
 * - `z.record(...)` at the top level — ZodRecord
 * - `z.object({}).passthrough()` — ZodObject with `unknownKeys === 'passthrough'`
 *
 * @param schema - The schema to validate
 * @throws ServiceError(INTERNAL_ERROR) when the schema is permissive/passthrough
 *
 * @example
 * // Throws at boot — rejects permissive schemas:
 * assertConcretePublicSchema(z.any());
 * assertConcretePublicSchema(z.unknown());
 * assertConcretePublicSchema(z.record(z.string(), z.unknown()));
 * assertConcretePublicSchema(z.object({ id: z.string() }).passthrough());
 *
 * // Passes — concrete schemas:
 * assertConcretePublicSchema(z.object({ id: z.string(), name: z.string() }));
 * assertConcretePublicSchema(z.array(z.object({ id: z.string() })));
 */
export const assertConcretePublicSchema = (schema: ZodTypeAny): void => {
    // This project uses @hono/zod-openapi which exposes Zod internals via
    // `_def.type` (a string like 'any', 'unknown', 'record', 'object') rather
    // than the standard `_def.typeName` ('ZodAny', 'ZodUnknown', etc.).
    // Both paths are checked for forward-compatibility should the Zod version
    // change in the future.
    // biome-ignore lint/suspicious/noExplicitAny: Zod internal _def access for schema introspection
    const def = (schema as any)._def as Record<string, unknown> | undefined;
    // Support both _def.type ('any') and _def.typeName ('ZodAny') conventions.
    const defType = (def?.type as string | undefined) ?? '';
    const defTypeName = (def?.typeName as string | undefined) ?? '';

    const isAny = defType === 'any' || defTypeName === 'ZodAny';
    const isUnknown = defType === 'unknown' || defTypeName === 'ZodUnknown';
    const isRecord = defType === 'record' || defTypeName === 'ZodRecord';
    const isObject = defType === 'object' || defTypeName === 'ZodObject';

    if (isAny) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Public responseSchema must not be z.any() — use a concrete z.object() schema (SPEC-210 PR5)'
        );
    }

    if (isUnknown) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Public responseSchema must not be z.unknown() — use a concrete z.object() schema (SPEC-210 PR5)'
        );
    }

    if (isRecord) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Public responseSchema must not be a top-level z.record() — use a concrete z.object() schema (SPEC-210 PR5)'
        );
    }

    if (isObject) {
        // Standard Zod: _def.unknownKeys === 'passthrough'
        // @hono/zod-openapi: _def.catchall._def.type === 'unknown' (set by .passthrough())
        // biome-ignore lint/suspicious/noExplicitAny: Zod internal _def access for schema introspection
        const catchallType = ((def?.catchall as any)?._def?.type as string | undefined) ?? '';
        const unknownKeys = (def?.unknownKeys as string | undefined) ?? '';
        const isPassthrough = unknownKeys === 'passthrough' || catchallType === 'unknown';
        if (isPassthrough) {
            throw new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                'Public responseSchema must not use .passthrough() — use a concrete z.object() schema without passthrough (SPEC-210 PR5)'
            );
        }
    }
};

/**
 * Strips a payload down to the fields declared in `responseSchema`.
 *
 * Behavior (strict mode — SPEC-087):
 * - If `responseSchema` is not provided, throws ServiceError(INTERNAL_ERROR). Every public route MUST declare a concrete responseSchema (SPEC-210 PR5).
 * - If `responseSchema.safeParse(data)` succeeds, returns the parsed (stripped) data.
 * - If parsing fails, logs the structured issues server-side and throws a
 *   `ServiceError(INTERNAL_ERROR)` so the global error handler returns 500. A
 *   drift between the declared response contract and the actual handler payload
 *   is treated as a server bug, not a runtime fallback. The caller never sees
 *   the unstripped payload, so admin-only fields cannot leak silently.
 *
 * Used by {@link createResponse} and {@link createPaginatedResponse} to enforce
 * tier-appropriate field exposure at runtime (SPEC-062, SPEC-087).
 *
 * @param data - The data to strip
 * @param responseSchema - Optional Zod schema describing the response contract
 * @param c - Optional Hono context to enrich diagnostic logs with method, path, requestId
 * @returns Stripped data on success
 * @throws ServiceError(INTERNAL_ERROR) when no schema is provided or when the schema rejects the payload
 */
export const stripWithSchema = <T>(data: T, responseSchema?: ZodTypeAny, c?: Context): T => {
    if (!responseSchema) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'stripWithSchema called without a responseSchema — every public route must declare a concrete schema (SPEC-210 PR5)'
        );
    }

    const parsed = responseSchema.safeParse(data);
    if (parsed.success) {
        return parsed.data as T;
    }

    logStripFailure(parsed.error.issues, c);
    throw new ServiceError(
        ServiceErrorCode.INTERNAL_ERROR,
        'Response payload does not match declared schema'
    );
};

/**
 * Maximum length for the JSON-serialized issue list embedded in the log entry.
 * Prevents pathological cases (huge payloads, deeply nested arrays) from blowing
 * up log volume while still providing enough detail to diagnose the drift.
 */
const STRIP_FAIL_ISSUES_MAX_BYTES = 4000;

/**
 * Logs a response-schema strip failure with full diagnostic detail.
 *
 * Structured fields are pre-formatted so they survive any logger configuration
 * (the API logger does not expand nested objects by default — passing the raw
 * `issues` array would render as `[Object]`). Production log aggregators
 * receive: a one-line human-readable summary, the full issue list as JSON
 * (truncated at {@link STRIP_FAIL_ISSUES_MAX_BYTES}), and request metadata
 * (method, path, requestId) for cross-referencing with traces.
 */
const logStripFailure = (issues: readonly ZodIssue[], c?: Context): void => {
    const summary = issues
        .slice(0, 5)
        .map((issue) => {
            const path = issue.path.length > 0 ? issue.path.map(String).join('.') : '<root>';
            const expected = 'expected' in issue ? ` expected=${String(issue.expected)}` : '';
            return `${path}: ${issue.message} (${issue.code}${expected})`;
        })
        .join('; ');
    const issuesJson = JSON.stringify(issues).slice(0, STRIP_FAIL_ISSUES_MAX_BYTES);

    apiLogger.error(
        {
            issuesCount: issues.length,
            summary,
            issuesJson,
            method: c?.req.method,
            path: c ? redactSecretPaths({ value: c.req.path }) : undefined,
            requestId: (c?.get('requestId') as string | undefined) ?? 'unknown'
        },
        'Response schema stripping failed',
        // Per-call override: expand the structured payload fully and skip text
        // truncation so the issuesJson and summary survive in stdout regardless
        // of the API logger's category-level config (default expandObjectLevels=0
        // would render the payload as `[Object]`). This is critical so production
        // log aggregators capture actionable diagnostic data, not opaque markers.
        { expandObjectLevels: -1, truncateLongText: false }
    );
};

/**
 * Helper function to create standardized API responses
 * Reduces boilerplate and ensures consistency across endpoints
 *
 * @param data - Payload to include in the response envelope
 * @param c - Hono context
 * @param statusCode - HTTP status code (default 200)
 * @param responseSchema - Zod schema used to strip sensitive fields from `data`
 *   via {@link stripWithSchema}. Required in practice (SPEC-210 PR5): the
 *   pipeline is fail-closed, so {@link stripWithSchema} throws
 *   `ServiceError(INTERNAL_ERROR)` when it is omitted. The parameter remains
 *   typed as optional only for signature backward compatibility; every caller
 *   MUST pass a concrete schema or the request fails with a 500.
 * @throws ServiceError(INTERNAL_ERROR) when no `responseSchema` is provided or
 *   when the schema rejects the payload (propagated from {@link stripWithSchema}).
 */
export const createResponse = <T = unknown>(
    data: T,
    c: Context,
    statusCode = 200,
    responseSchema?: ZodTypeAny
) => {
    const stripped = stripWithSchema(data, responseSchema, c);
    const response: ApiResponse<T> = {
        success: true,
        data: stripped,
        metadata: {
            timestamp: new Date().toISOString(),
            requestId: c.get('requestId') || 'unknown'
        }
    };

    return c.json(response, statusCode as 200 | 201 | 202);
};

/**
 * Helper function to create error responses.
 *
 * The `reason` field, when present on the error object, is included
 * unconditionally in the JSON payload regardless of `HOSPEDA_API_DEBUG_ERRORS`.
 * It is a machine-readable identifier that clients may use for branching without
 * requiring debug mode to be enabled.
 *
 * Standardizes error response format across all endpoints.
 */
export const createErrorResponse = (
    error: { code: string; message: string; details?: unknown; reason?: string },
    c: Context,
    statusCode = 400,
    extraHeaders?: Record<string, string>
) => {
    const response: ErrorResponse = {
        success: false,
        error: {
            code: error.code,
            message: error.message,
            details: error.details,
            ...(error.reason === undefined ? {} : { reason: error.reason })
        },
        metadata: {
            timestamp: new Date().toISOString(),
            requestId: c.get('requestId') || 'unknown'
        }
    };

    return c.json(response, statusCode as 400 | 500, extraHeaders);
};

/**
 * Options for {@link createPaginatedResponse}.
 */
export interface PaginatedResponseOptions {
    /**
     * What to do with an item that fails the response schema.
     * - `'throw'` (default): the whole response is a 500 (strict, SPEC-087).
     * - `'drop'`: the item is omitted and logged (HOS-2177); if every row fails it still throws. Used by
     *   PUBLIC listings, where one legacy/hand-loaded row must not blank the page
     *   for everybody. The dropped row is never serialized, so nothing leaks.
     */
    readonly invalidItems?: 'throw' | 'drop';
}

/** Maximum number of dropped item ids included in the aggregated log entry. */
const DROPPED_IDS_LOG_CAP = 10;

/**
 * Validates each item against `responseSchema`, omitting the ones that fail and
 * logging them in ONE aggregated `error` entry per request (count, first ids,
 * issue summary, path, requestId). Never emits an unstripped payload.
 *
 * When EVERY row of a non-empty page fails, the drift is systemic rather than a
 * stray bad row: this throws like {@link stripWithSchema} so the answer is a 500
 * and not an empty 200 that an edge cache would keep serving.
 */
const dropInvalidItems = (items: unknown[], responseSchema: ZodTypeAny, c?: Context): unknown[] => {
    const kept: unknown[] = [];
    const droppedIds: string[] = [];
    let droppedCount = 0;
    let firstIssues: readonly ZodIssue[] = [];

    for (const item of items) {
        const parsed = responseSchema.safeParse(item);
        if (parsed.success) {
            kept.push(parsed.data);
            continue;
        }
        if (droppedCount === 0) firstIssues = parsed.error.issues;
        droppedCount += 1;
        const id = (item as { id?: unknown } | null)?.id;
        if (typeof id === 'string' && droppedIds.length < DROPPED_IDS_LOG_CAP) {
            droppedIds.push(id);
        }
    }

    if (droppedCount === 0) return kept;

    const summary = firstIssues
        .slice(0, 5)
        .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
        .join('; ');
    apiLogger.error(
        {
            droppedCount,
            totalCount: items.length,
            droppedIds,
            summary,
            issuesJson: JSON.stringify(firstIssues).slice(0, STRIP_FAIL_ISSUES_MAX_BYTES),
            method: c?.req.method,
            path: c ? redactSecretPaths({ value: c.req.path }) : undefined,
            requestId: (c?.get('requestId') as string | undefined) ?? 'unknown'
        },
        kept.length === 0
            ? 'Response schema stripping failed: every list item is invalid'
            : 'Dropped list items that do not match the declared response schema',
        { expandObjectLevels: -1, truncateLongText: false }
    );

    if (kept.length === 0) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Response payload does not match declared schema'
        );
    }
    return kept;
};

/**
 * Helper function to create paginated responses for list/search endpoints
 * Handles the specific structure required by paginatedListResponseSchema
 *
 * @param items - Array of result items for the current page
 * @param pagination - Pagination metadata (untouched by schema stripping)
 * @param c - Hono context
 * @param statusCode - HTTP status code (default 200)
 * @param responseSchema - Optional Zod schema applied to EACH item via
 *   {@link stripWithSchema} to enforce tier-appropriate field exposure at
 *   runtime (SPEC-062). Pagination metadata is never stripped.
 *   Throws ServiceError(INTERNAL_ERROR) when no responseSchema is provided (SPEC-210 PR5 fail-closed).
 * @param options - See {@link PaginatedResponseOptions}. With `invalidItems: 'drop'`
 *   a row that fails the schema is left out and logged (one aggregated `error` entry) instead of answering 500 (HOS-2177),
 *   unless EVERY row of a non-empty page fails, which still throws (systemic drift).
 *   `pagination.total` is NOT adjusted: it counts rows in the database, and the
 *   count of dropped rows is unknown to the caller.
 */
export const createPaginatedResponse = (
    items: unknown[],
    pagination: PaginationMetadata,
    c: Context,
    statusCode = 200,
    responseSchema?: ZodTypeAny,
    options: PaginatedResponseOptions = {}
) => {
    if (!responseSchema) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'createPaginatedResponse called without a responseSchema — every public list route must declare a concrete schema (SPEC-210 PR5)'
        );
    }
    const strippedItems =
        options.invalidItems === 'drop'
            ? dropInvalidItems(items, responseSchema, c)
            : items.map((item) => stripWithSchema(item, responseSchema, c));

    const response: ApiResponse<{ items: unknown[]; pagination: PaginationMetadata }> = {
        success: true,
        data: {
            items: strippedItems,
            pagination
        },
        metadata: {
            timestamp: new Date().toISOString(),
            requestId: c.get('requestId') || 'unknown'
            // Note: total and count are available in data.pagination
            // Removed from metadata to avoid duplication
        }
    };

    return c.json(response, statusCode as 200);
};

/**
 * `ServiceErrorCode`s whose `details` is part of the PUBLIC error contract,
 * not a debug-only field (HOS-700).
 *
 * `handleRouteError` otherwise strips `error.details` unless
 * `HOSPEDA_API_DEBUG_ERRORS` is on — but for these two codes the client
 * genuinely needs the structured payload to render the right copy:
 * `LIMIT_REACHED` carries `limitKey` (which limit was hit, e.g.
 * `max_accommodations`) and `ENTITLEMENT_REQUIRED` carries the entitlement
 * key gating the action. Without it, `apps/web/src/lib/billing-limit-error.ts`
 * cannot distinguish one limit from another and falls back to the generic
 * "you hit a limit" copy for every limit, including in production.
 *
 * This list is deliberately short and was chosen by the issue owner over
 * opening `details` for every 4xx (see HOS-700's decision comment) — adding a
 * code here changes the public API contract, so update
 * `apps/api/docs/error-contract.md` in the same change and do not generalize
 * this to "all 4xx" without going back to the owner.
 */
const PUBLIC_DETAILS_ERROR_CODES: ReadonlySet<ServiceErrorCode> = new Set([
    ServiceErrorCode.LIMIT_REACHED,
    ServiceErrorCode.ENTITLEMENT_REQUIRED,
    // HOS-2336 AC-3.4: the admin catalog names how many partners still use the
    // type (`details.count`) so the confirm dialog can say it. Only the count
    // and the type id travel; no partner data.
    ServiceErrorCode.PARTNER_TYPE_IN_USE,
    // Multi-unit accommodations — complexes & hotels (HOS-55). The 16 codes
    // whose `details` is part of the public error contract (docs/02 §4): the
    // web branches on their shape to render cause-specific copy in production.
    ServiceErrorCode.STALE_VERSION,
    ServiceErrorCode.UNIT_NAME_TAKEN,
    ServiceErrorCode.UNITS_WOULD_BE_DISCARDED,
    ServiceErrorCode.FAMILY_INCOMPATIBLE_GROUPS,
    ServiceErrorCode.PUBLISHED_UNIT_REQUIREMENT,
    ServiceErrorCode.LISTING_NOT_PUBLISHED,
    ServiceErrorCode.UNIT_HAS_FUTURE_OCCUPANCY,
    ServiceErrorCode.UNIT_DATES_TAKEN,
    ServiceErrorCode.CALENDAR_ALREADY_CONNECTED,
    ServiceErrorCode.UNIT_INCOMPLETE,
    ServiceErrorCode.DERIVED_FROM_UNITS,
    ServiceErrorCode.UNIT_COUNT_EXCEEDED,
    ServiceErrorCode.TYPE_NOT_ALLOWED_FOR_FAMILY,
    ServiceErrorCode.UNIT_CURRENCY_MISMATCH,
    ServiceErrorCode.KEEP_SELECTION_INVALID,
    ServiceErrorCode.CONVERSION_SOURCES_INVALID
]);

/**
 * Logs a route error at the level appropriate to its severity (HOS-622).
 *
 * A 404/410-shaped `ServiceError`, or a raw 401/403 `HTTPException`, is a
 * CORRECT response — not an application fault. Logging every one of them as
 * `error` with a full stack trace trains whoever reads the logs (the
 * project's own staging/prod smoke method is "watch api logs after every
 * action" — see CLAUDE.md) to ignore ERROR-level noise, and floods Sentry
 * with non-actionable events. Only `error`-level entries carry the full
 * error object (and therefore its stack); `info`/`warn` get a compact
 * projection instead, with no stack.
 *
 * This function does NOT decide which levels those are — it applies whatever
 * `resolveErrorLogLevel` / `resolveHttpStatusLogLevel` return, and both
 * default to `error` for anything they do not explicitly list. Notably a 422
 * business-rule rejection is NOT downgraded today (see the pinning test in
 * `response-helpers.handle-route-error.test.ts`); widening that is a
 * contract change, not a tweak to this helper.
 *
 * @param level - The resolved log level.
 * @param error - The original error. Logged in full only when `level` is `error`.
 * @param compact - `code`/`status` to log instead of the full object when
 *   `level` is not `error`.
 */
const logRouteError = (
    level: ErrorLogLevel,
    error: unknown,
    compact: { code?: string; status: number }
): void => {
    if (level === 'error') {
        apiLogger.error({ message: 'Route error', error });
        return;
    }
    apiLogger[level]({ message: 'Route error', ...compact });
};

/**
 * Turns an error thrown by a route handler into its response, and logs it.
 *
 * Provides consistent error handling across all endpoints. `error.details` is
 * debug-only except for the narrow public contract cases: the codes in
 * {@link PUBLIC_DETAILS_ERROR_CODES}, the `SECTION_ABSENT`, `DUPLICATE_LOCATION` and
 * `PARTNER_APPLICATION_WAIT_ACTIVE` (the public form shows its `reapplyAfter` date) reasons, the
 * stable venue reservation reasons (HOS-2275, `details.reason` is what the client branches on), the
 * `MODERATION_ALREADY_RESOLVED` reason (HOS-4141, `details.currentState` refreshes the card), the
 * `DIRECT_EMAIL_AUDIENCE_CHANGED` reason (HOS-3829, the new numbers of the group), the
 * two AI provider address reasons (HOS-4435, `details.field` is where the panel shows it), the
 * `VALIDATION_ERROR` + `NO_SOURCE_TEXT` reason of "Traducir con IA" (HOS-2658 AC-20), and the
 * business-lines invalid reason, whose `{ field, reason }` payload the owner
 * form needs to render the cause of the rejection in production. The
 * business-line case is gated on the propagated top-level `reason` alone; the
 * details shape is never treated as proof.
 */
const buildRouteErrorResponse = (error: unknown, c: Context) => {
    // HOS-607: a cross-field refinement rejection raised by `parseRefinedBody`
    // — the second-line check two routes still run for reasons of their own,
    // now that the factory no longer drops `.refine()` when it rebuilds the
    // OpenAPI request schema (HOS-425; see utils/refined-body.ts) — carries
    // the full `transformZodError` payload. Render it in the SAME rich shape
    // (`details`/`summary`/`userFriendlyMessage`) the OpenAPI request
    // validator's `defaultHook` (utils/create-app.ts) already uses for an
    // ordinary field-level rejection on the same route, instead of flattening
    // it to the generic `{code, message}` envelope below. Checked BEFORE the
    // `ServiceError` branch since this class extends it.
    if (error instanceof RefinedBodyValidationError) {
        const { validation } = error;
        // This branch returns before the per-type levelling below, so it logs
        // for itself. It deliberately keeps the `error` level this path had
        // before HOS-622: 400 is not among the statuses either resolver
        // downgrades, so routing it through them would produce the same level
        // anyway — and quietly widening the downgrade to 400 while resolving a
        // merge conflict is exactly the kind of scope creep this change is
        // trying to stop. Revisit it together with the 422 question.
        logRouteError(resolveHttpStatusLogLevel(400), error, {
            code: validation.code,
            status: 400
        });
        return c.json(
            {
                success: false,
                error: {
                    code: validation.code,
                    // R5 — same addition as the `defaultHook` in
                    // utils/create-app.ts; these three emitters of the rich
                    // validation body must stay byte-identical.
                    message: validation.userFriendlyMessage,
                    messageKey: validation.messageKey,
                    details: validation.details,
                    summary: validation.summary,
                    userFriendlyMessage: validation.userFriendlyMessage
                },
                metadata: {
                    timestamp: new Date().toISOString(),
                    requestId: c.get('requestId') || 'unknown'
                }
            },
            400
        );
    }

    // Check for ServiceError first (most specific)
    if (error instanceof ServiceError) {
        const override = resolveServiceErrorOverride(error);
        // Map ServiceErrorCode to HTTP status codes
        let statusCode = 500;

        // Keep this switch aligned with `ERROR_CODE_TO_HTTP` in
        // `middlewares/response.ts` — that table is the source of truth for the
        // global onError handler. Routes throwing ServiceError from inside
        // `createCRUDRoute`'s try/catch land here, while routes that let the
        // throw bubble up land in the global handler. Both paths MUST agree on
        // status, otherwise the same error code yields different HTTP statuses
        // depending on where in the stack the catch happens (the upload route's
        // LIMIT_REACHED → 500 regression in SPEC-143 Block 1 smoke A.2 came
        // from `LIMIT_REACHED`/`ENTITLEMENT_REQUIRED`/`QUOTA_EXCEEDED` falling
        // through to the default 500 here while the global table mapped them
        // to 403/403/429 correctly).
        switch (error.code) {
            case ServiceErrorCode.NOT_FOUND:
                statusCode = 404;
                break;
            case ServiceErrorCode.VALIDATION_ERROR:
            case ServiceErrorCode.INVALID_PAGINATION_PARAMS:
                statusCode = override?.statusCode ?? 400;
                break;
            case ServiceErrorCode.ALREADY_EXISTS:
            case ServiceErrorCode.FAQ_DRAFT_NOT_ELIGIBLE:
                statusCode = 409;
                break;
            case ServiceErrorCode.UNAUTHORIZED:
                statusCode = 401;
                break;
            case ServiceErrorCode.FORBIDDEN:
            case ServiceErrorCode.EMAIL_NOT_VERIFIED:
            case ServiceErrorCode.LIMIT_REACHED:
            case ServiceErrorCode.ENTITLEMENT_REQUIRED:
                statusCode = 403;
                break;
            case ServiceErrorCode.QUOTA_EXCEEDED:
                statusCode = 429;
                break;
            case ServiceErrorCode.NOT_IMPLEMENTED:
                statusCode = 501;
                break;
            case ServiceErrorCode.CONFIGURATION_ERROR:
                statusCode = 500;
                break;
            case ServiceErrorCode.SERVICE_UNAVAILABLE:
                statusCode = 503;
                break;
            case ServiceErrorCode.PROVIDER_ERROR:
                statusCode = 502;
                break;
            case ServiceErrorCode.PROVIDER_RATE_LIMITED:
                statusCode = 503;
                break;
            case ServiceErrorCode.PROVIDER_TIMEOUT:
                statusCode = 504;
                break;
            case ServiceErrorCode.PLAN_DISABLED:
            case ServiceErrorCode.GONE:
                statusCode = 410;
                break;
            // Change-password: current-password mismatch (HOS-612)
            case ServiceErrorCode.PASSWORD_INCORRECT:
                statusCode = 400;
                break;
            // Host-trade benefit usage + reviews (HOS-376 §7.5)
            case ServiceErrorCode.HOST_NOT_FOUND:
                statusCode = 404;
                break;
            case ServiceErrorCode.USAGE_PENDING_EXISTS:
            case ServiceErrorCode.REVIEW_ALREADY_EXISTS:
            // Admin-paused self-service signups (platform_settings['billing.paidSignupsFreeze'], HOS-1749)
            case ServiceErrorCode.NEW_PAID_SIGNUPS_FROZEN:
            case ServiceErrorCode.ADDON_PURCHASES_FROZEN:
            // Provider trade catalog: deleting a group/category still in use (HOS-919)
            case ServiceErrorCode.CATEGORY_IN_USE:
            // Partner type catalog: deactivating/deleting a type partners still use (HOS-2336)
            case ServiceErrorCode.PARTNER_TYPE_IN_USE:
            // WhatsApp link review already resolved or superseded (HOS-2939)
            case ServiceErrorCode.LINK_REVIEW_NOT_PENDING:
            // Calendar retry on a soft-disconnected connection (HOS-3819)
            case ServiceErrorCode.CALENDAR_CONNECTION_INACTIVE:
                statusCode = 409;
                break;
            case ServiceErrorCode.DECLARATION_BLOCKED:
            case ServiceErrorCode.DECLARATION_SUSPENDED:
            case ServiceErrorCode.NO_CONFIRMED_USAGE:
            case ServiceErrorCode.SELF_REVIEW_FORBIDDEN:
            case ServiceErrorCode.SELF_USAGE_FORBIDDEN:
            // Sandbox (demo) account refused a write (HOS-2184)
            case ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY:
                statusCode = 403;
                break;
            case ServiceErrorCode.PROVIDER_REVOKED:
            case ServiceErrorCode.PRICE_ALERT_NO_PRICE:
                statusCode = 422;
                break;
            // Multi-unit accommodations — complexes & hotels (HOS-55)
            case ServiceErrorCode.STALE_VERSION:
            case ServiceErrorCode.UNIT_NAME_TAKEN:
            case ServiceErrorCode.UNITS_WOULD_BE_DISCARDED:
            case ServiceErrorCode.FAMILY_INCOMPATIBLE_GROUPS:
            case ServiceErrorCode.PUBLISHED_UNIT_REQUIREMENT:
            case ServiceErrorCode.LISTING_NOT_PUBLISHED:
            case ServiceErrorCode.UNIT_HAS_FUTURE_OCCUPANCY:
            case ServiceErrorCode.UNIT_DATES_TAKEN:
            case ServiceErrorCode.CALENDAR_ALREADY_CONNECTED:
            case ServiceErrorCode.FAMILY_LOCKED:
            case ServiceErrorCode.LAST_OPERATIVE_UNIT:
            case ServiceErrorCode.CONVERSION_NOT_ACCEPTED:
            case ServiceErrorCode.CONVERSION_STALE:
            case ServiceErrorCode.CONVERSION_ALREADY_APPLIED:
            case ServiceErrorCode.CONVERSION_PLAN_REQUIRED:
                statusCode = 409;
                break;
            case ServiceErrorCode.UNIT_INCOMPLETE:
            case ServiceErrorCode.DERIVED_FROM_UNITS:
            case ServiceErrorCode.UNIT_COUNT_EXCEEDED:
            case ServiceErrorCode.TYPE_NOT_ALLOWED_FOR_FAMILY:
            case ServiceErrorCode.UNIT_CURRENCY_MISMATCH:
            case ServiceErrorCode.KEEP_SELECTION_INVALID:
            case ServiceErrorCode.CONVERSION_SOURCES_INVALID:
            case ServiceErrorCode.UNIT_REQUIRED:
            case ServiceErrorCode.FAMILY_HAS_NO_UNITS:
            case ServiceErrorCode.FAMILY_NOT_AVAILABLE:
            case ServiceErrorCode.BED_SALE_REQUIRES_HOTEL:
            case ServiceErrorCode.UNIT_PHOTO_CANNOT_BE_COVER:
            case ServiceErrorCode.CALENDAR_SELF_IMPORT:
            case ServiceErrorCode.UNIT_GROUP_NOT_IN_LISTING:
            case ServiceErrorCode.CONVERSION_ADDRESS_MISMATCH:
            case ServiceErrorCode.CONVERSION_CURRENCY_MISMATCH:
                statusCode = 422;
                break;
            default:
                statusCode = 500;
                break;
        }

        // HOS-622: level the log the same way `createErrorHandler`
        // (middlewares/response.ts) does for the same `ServiceError.code` —
        // an expected outcome (NOT_FOUND, GONE, ...) never logs at `error`.
        logRouteError(resolveErrorLogLevel(error.code), error, {
            code: error.code,
            status: statusCode
        });

        // Emit Retry-After for rate-limited provider responses (SPEC-149 Part B).
        // Mirrors the same logic in `createErrorHandler` (middlewares/response.ts).
        // Routes whose handlers are wrapped by `createCRUDRoute` land here instead
        // of in `onError`, so Retry-After must be set in both code paths.
        let retryAfterHeaders: Record<string, string> | undefined;
        if (error.code === ServiceErrorCode.PROVIDER_RATE_LIMITED) {
            const det = error.details;
            if (
                det !== null &&
                typeof det === 'object' &&
                'retryAfter' in (det as Record<string, unknown>) &&
                typeof (det as Record<string, unknown>).retryAfter === 'number'
            ) {
                retryAfterHeaders = {
                    'Retry-After': String((det as Record<string, unknown>).retryAfter as number)
                };
            }
        }

        // HOS-2296: whatever ends up >= 500 never echoes the service's own
        // message, details or reason (the real error was logged above).
        const safe = maskServerErrorPayload({
            statusCode,
            debugErrors: env.HOSPEDA_API_DEBUG_ERRORS,
            payload: {
                message: error.message,
                details:
                    env.HOSPEDA_API_DEBUG_ERRORS ||
                    PUBLIC_DETAILS_ERROR_CODES.has(error.code) ||
                    error.reason === 'SECTION_ABSENT' ||
                    error.reason === DUPLICATE_LOCATION_REASON ||
                    error.reason === LOCATION_EXCEPTION_REASONS.REVOKE_CONFLICT ||
                    error.reason === BUSINESS_LINES_INVALID_REASON ||
                    error.reason === PARTNER_APPLICATION_WAIT_ACTIVE ||
                    error.reason === MODERATION_ALREADY_RESOLVED_REASON ||
                    error.reason === AI_PROVIDER_URL_NOT_ALLOWED_REASON ||
                    error.reason === AI_KEY_REQUIRED_FOR_NEW_HOST_REASON ||
                    isVenueReservationReason(error.reason) ||
                    // HOS-1040: the editor needs `details.confirmed`.
                    error.reason === 'CAPACITY_BELOW_CONFIRMED' ||
                    (error.code === ServiceErrorCode.ALREADY_EXISTS &&
                        error.reason === DIRECT_EMAIL_AUDIENCE_CHANGED_REASON) ||
                    (error.code === ServiceErrorCode.VALIDATION_ERROR &&
                        error.reason === NO_SOURCE_TEXT_REASON)
                        ? error.details
                        : undefined
            }
        });

        // `reason` is a machine identifier the web app branches on even for a
        // 5xx (HOS-1968 transient provider reasons, CREATION_NOT_APPLIED), and
        // `createErrorResponse` documents it as unconditional: it is not masked.
        return createErrorResponse(
            { code: override?.code ?? error.code, ...safe, reason: error.reason },
            c,
            statusCode,
            retryAfterHeaders
        );
    }

    // Check for Hono HTTPException (thrown by route handlers for known errors)
    if (error instanceof HTTPException) {
        const statusCode = error.status;
        const message = error.message;

        // HOS-622: level the log the same way `createErrorHandler`
        // (middlewares/response.ts) does for the same HTTP status — a raw
        // 401/403/404 `HTTPException` never logs at `error`.
        logRouteError(resolveHttpStatusLogLevel(statusCode), error, { status: statusCode });

        // Map HTTP status to error code through the SHARED table in
        // `utils/http-error-codes.ts`, which `createErrorHandler`
        // (middlewares/response.ts) reads too.
        //
        // These are twin formatters — route-factory routes land here,
        // everything else lands in `app.onError` — and they used to hold
        // separate copies of this mapping "kept in sync by comment". They
        // drifted: a status missing from a copy became INTERNAL_ERROR, which
        // the UI renders as "something broke on our side". That is how a 402
        // entitlement gate ended up blaming the platform (HOS-283) and how
        // every 422 came to announce itself as a server fault (H-105). One
        // table means there is nothing left to keep in sync.
        const code = resolveErrorCodeForStatus(statusCode);
        // Same whitelisted projection the global handler applies, so a 402 gets
        // its cause-specific `reason` on BOTH paths. Emitting only the code here
        // would send the client to the generic plan copy — which for a past-due
        // customer is the wrong remedy, i.e. the very bug being fixed.
        const entitlementCause = readEntitlementCause(error);

        const safe = maskServerErrorPayload({
            statusCode,
            debugErrors: env.HOSPEDA_API_DEBUG_ERRORS,
            payload: { message, details: entitlementCause.details }
        });

        return createErrorResponse(
            {
                code,
                ...safe,
                ...(entitlementCause.reason ? { reason: entitlementCause.reason } : {})
            },
            c,
            statusCode
        );
    }

    // HOS-1174: a driver-reported constraint violation is an EXPECTED
    // client-facing outcome, so it is resolved BEFORE the blanket `error` log
    // below. This PR turned a class of 500s into 409s; leaving them under that
    // log would emit a full stack — and an `app_log_entries` row — for every
    // double click that now answers 409, which is precisely the ERROR-stream
    // flooding HOS-622 / HOS-283 set out to stop (see `logRouteError`'s JSDoc).
    // `warn` matches the tier those decisions already use for a 403 gate.
    //
    // `resolveHttpStatusLogLevel` is deliberately NOT changed for 409: it is
    // shared with `createErrorHandler`, so editing it would re-level every
    // conflict on both paths — a contract change, not a tweak to this helper.
    const dbEntity = error instanceof DbError ? error.entity : 'record';
    const constraintViolation = buildConstraintViolationResponse(error, dbEntity);
    if (constraintViolation) {
        logRouteError('warn', error, {
            code: constraintViolation.payload.code,
            status: constraintViolation.status
        });
        return createErrorResponse(constraintViolation.payload, c, constraintViolation.status);
    }

    // Everything below is a genuine fault, not an EXPECTED client-facing
    // outcome (DbError, an untyped `Error`, or a non-Error thrown value):
    // fail-safe default stays `error` with the full object/stack (HOS-622).
    apiLogger.error({ message: 'Route error', error });

    // Check for DbError (database errors from models)
    if (error instanceof DbError) {
        // Check for foreign key constraint violations
        if (error.message.includes('violates foreign key constraint')) {
            return createErrorResponse(
                {
                    code: 'INVALID_REFERENCE',
                    message: 'Invalid reference: The specified resource does not exist',
                    details: env.HOSPEDA_API_DEBUG_ERRORS ? error.message : undefined
                },
                c,
                400
            );
        }

        // HOS-1061: a unique-constraint violation is a state conflict, not a
        // server fault — answer 409 ALREADY_EXISTS naming the conflicting
        // field instead of falling through to the generic 500 DATABASE_ERROR
        // below. Applies to every entity with a `.unique()` column (partners,
        // posts, events, destinations, ...), since the check is generic over
        // `DbError#message`, not partner-specific.
        const uniqueViolation = buildUniqueViolationErrorPayload(error.message, error.entity);
        if (uniqueViolation) {
            return createErrorResponse(uniqueViolation, c, 409);
        }

        // Other database errors are server errors
        return createErrorResponse(
            {
                code: 'DATABASE_ERROR',
                message: 'A database error occurred',
                details: env.HOSPEDA_API_DEBUG_ERRORS ? error.message : undefined
            },
            c,
            500
        );
    }

    if (error instanceof Error) {
        const routeError = error as Error & {
            readonly statusCode?: number;
            readonly code?: string;
            readonly details?: unknown;
        };
        if (
            routeError.statusCode === 409 &&
            routeError.code === 'CONFLICT' &&
            routeError.details !== undefined
        ) {
            return createErrorResponse(
                { code: routeError.code, message: routeError.message, details: routeError.details },
                c,
                409
            );
        }

        // Check for ServiceErrorCode prefix in message (e.g., "NOT_FOUND: Resource not found")
        // This handles errors thrown with format `throw new Error(`${result.error.code}: ${result.error.message}`)`
        const errorCodeMatch = error.message.match(/^([A-Z_]+):\s*(.+)$/);
        if (errorCodeMatch?.[1] && errorCodeMatch[2]) {
            const codeStr = errorCodeMatch[1];
            const message = errorCodeMatch[2];
            const code = codeStr as ServiceErrorCode;

            // Map ServiceErrorCode to HTTP status codes
            const statusCodeMap: Record<string, number> = {
                [ServiceErrorCode.NOT_FOUND]: 404,
                [ServiceErrorCode.VALIDATION_ERROR]: 400,
                [ServiceErrorCode.INVALID_PAGINATION_PARAMS]: 400,
                [ServiceErrorCode.ALREADY_EXISTS]: 409,
                [ServiceErrorCode.UNAUTHORIZED]: 401,
                [ServiceErrorCode.FORBIDDEN]: 403,
                [ServiceErrorCode.EMAIL_NOT_VERIFIED]: 403,
                [ServiceErrorCode.NOT_IMPLEMENTED]: 501,
                [ServiceErrorCode.INTERNAL_ERROR]: 500,
                [ServiceErrorCode.CONFIGURATION_ERROR]: 500,
                [ServiceErrorCode.SERVICE_UNAVAILABLE]: 503,
                [ServiceErrorCode.PROVIDER_ERROR]: 502,
                [ServiceErrorCode.PROVIDER_RATE_LIMITED]: 503,
                [ServiceErrorCode.PROVIDER_TIMEOUT]: 504,
                [ServiceErrorCode.PLAN_DISABLED]: 410,
                [ServiceErrorCode.GONE]: 410,
                // Change-password: current-password mismatch (HOS-612)
                [ServiceErrorCode.PASSWORD_INCORRECT]: 400,
                // These three were missing, so a legacy `"CODE: message"` error
                // carrying them fell through `?? 500` — an entitlement or limit
                // refusal reaching the client as a server fault, which reads as
                // "the site is broken" instead of "your plan does not cover this".
                [ServiceErrorCode.QUOTA_EXCEEDED]: 429,
                [ServiceErrorCode.LIMIT_REACHED]: 403,
                [ServiceErrorCode.ENTITLEMENT_REQUIRED]: 403,
                // Host-trade benefit usage + reviews (HOS-376 §7.5)
                [ServiceErrorCode.HOST_NOT_FOUND]: 404,
                [ServiceErrorCode.USAGE_PENDING_EXISTS]: 409,
                [ServiceErrorCode.DECLARATION_BLOCKED]: 403,
                [ServiceErrorCode.DECLARATION_SUSPENDED]: 403,
                [ServiceErrorCode.NO_CONFIRMED_USAGE]: 403,
                [ServiceErrorCode.SELF_REVIEW_FORBIDDEN]: 403,
                [ServiceErrorCode.SELF_USAGE_FORBIDDEN]: 403,
                [ServiceErrorCode.REVIEW_ALREADY_EXISTS]: 409,
                [ServiceErrorCode.PROVIDER_REVOKED]: 422,
                [ServiceErrorCode.PRICE_ALERT_NO_PRICE]: 422,
                [ServiceErrorCode.FAQ_DRAFT_NOT_ELIGIBLE]: 409,
                // Admin-paused self-service signups (platform_settings['billing.paidSignupsFreeze'], HOS-1749)
                [ServiceErrorCode.NEW_PAID_SIGNUPS_FROZEN]: 409,
                [ServiceErrorCode.ADDON_PURCHASES_FROZEN]: 409,
                // Provider trade catalog: deleting a group/category still in use (HOS-919)
                [ServiceErrorCode.CATEGORY_IN_USE]: 409,
                // Partner type catalog: deactivating/deleting a type partners still use (HOS-2336)
                [ServiceErrorCode.PARTNER_TYPE_IN_USE]: 409,
                // WhatsApp link review already resolved or superseded (HOS-2939)
                [ServiceErrorCode.LINK_REVIEW_NOT_PENDING]: 409,
                // Calendar retry on a soft-disconnected connection (HOS-3819)
                [ServiceErrorCode.CALENDAR_CONNECTION_INACTIVE]: 409,
                // Sandbox (demo) account refused a write (HOS-2184)
                [ServiceErrorCode.SANDBOX_ACCOUNT_READ_ONLY]: 403,
                // Multi-unit accommodations — complexes & hotels (HOS-55)
                [ServiceErrorCode.STALE_VERSION]: 409,
                [ServiceErrorCode.UNIT_NAME_TAKEN]: 409,
                [ServiceErrorCode.UNITS_WOULD_BE_DISCARDED]: 409,
                [ServiceErrorCode.FAMILY_INCOMPATIBLE_GROUPS]: 409,
                [ServiceErrorCode.PUBLISHED_UNIT_REQUIREMENT]: 409,
                [ServiceErrorCode.LISTING_NOT_PUBLISHED]: 409,
                [ServiceErrorCode.UNIT_HAS_FUTURE_OCCUPANCY]: 409,
                [ServiceErrorCode.UNIT_DATES_TAKEN]: 409,
                [ServiceErrorCode.CALENDAR_ALREADY_CONNECTED]: 409,
                [ServiceErrorCode.FAMILY_LOCKED]: 409,
                [ServiceErrorCode.LAST_OPERATIVE_UNIT]: 409,
                [ServiceErrorCode.CONVERSION_NOT_ACCEPTED]: 409,
                [ServiceErrorCode.CONVERSION_STALE]: 409,
                [ServiceErrorCode.CONVERSION_ALREADY_APPLIED]: 409,
                [ServiceErrorCode.CONVERSION_PLAN_REQUIRED]: 409,
                [ServiceErrorCode.UNIT_INCOMPLETE]: 422,
                [ServiceErrorCode.DERIVED_FROM_UNITS]: 422,
                [ServiceErrorCode.UNIT_COUNT_EXCEEDED]: 422,
                [ServiceErrorCode.TYPE_NOT_ALLOWED_FOR_FAMILY]: 422,
                [ServiceErrorCode.UNIT_CURRENCY_MISMATCH]: 422,
                [ServiceErrorCode.KEEP_SELECTION_INVALID]: 422,
                [ServiceErrorCode.CONVERSION_SOURCES_INVALID]: 422,
                [ServiceErrorCode.UNIT_REQUIRED]: 422,
                [ServiceErrorCode.FAMILY_HAS_NO_UNITS]: 422,
                [ServiceErrorCode.FAMILY_NOT_AVAILABLE]: 422,
                [ServiceErrorCode.BED_SALE_REQUIRES_HOTEL]: 422,
                [ServiceErrorCode.UNIT_PHOTO_CANNOT_BE_COVER]: 422,
                [ServiceErrorCode.CALENDAR_SELF_IMPORT]: 422,
                [ServiceErrorCode.UNIT_GROUP_NOT_IN_LISTING]: 422,
                [ServiceErrorCode.CONVERSION_ADDRESS_MISMATCH]: 422,
                [ServiceErrorCode.CONVERSION_CURRENCY_MISMATCH]: 422
            };

            const statusCode = statusCodeMap[code] ?? 500;
            const safe = maskServerErrorPayload({
                statusCode,
                debugErrors: env.HOSPEDA_API_DEBUG_ERRORS,
                payload: {
                    message,
                    details: env.HOSPEDA_API_DEBUG_ERRORS ? error.message : undefined
                }
            });
            return createErrorResponse({ code, ...safe }, c, statusCode);
        }

        // Check for foreign key constraint violations (client errors, not server errors)
        if (error.message.includes('violates foreign key constraint')) {
            return createErrorResponse(
                {
                    code: 'INVALID_REFERENCE',
                    message: 'Invalid reference: The specified resource does not exist',
                    details: env.HOSPEDA_API_DEBUG_ERRORS ? error.message : undefined
                },
                c,
                400
            );
        }

        // HOS-1061: same unique-violation handling as the DbError branch
        // above, for a bare Error carrying the same Postgres message (e.g.
        // one that bypassed DbError wrapping). No `.entity` to name here, so
        // the message falls back to the generic "record".
        const uniqueViolation = buildUniqueViolationErrorPayload(error.message, 'record');
        if (uniqueViolation) {
            return createErrorResponse(uniqueViolation, c, 409);
        }

        // Check for validation errors
        if (error.message.includes('validation') || error.message.includes('Invalid')) {
            return createErrorResponse(
                {
                    code: 'VALIDATION_ERROR',
                    message: error.message,
                    details: env.HOSPEDA_API_DEBUG_ERRORS ? error.message : undefined
                },
                c,
                400
            );
        }

        return createErrorResponse(
            {
                code: 'INTERNAL_ERROR',
                message: 'An unexpected error occurred',
                details: env.HOSPEDA_API_DEBUG_ERRORS ? error.message : undefined
            },
            c,
            500
        );
    }

    // Handle errors that are objects but not Error instances (e.g., DbError)
    if (error && typeof error === 'object' && 'message' in error) {
        const errorMessage = String(error.message);

        // Check for foreign key constraint violations
        if (errorMessage.includes('violates foreign key constraint')) {
            return createErrorResponse(
                {
                    code: 'INVALID_REFERENCE',
                    message: 'Invalid reference: The specified resource does not exist',
                    details: env.HOSPEDA_API_DEBUG_ERRORS ? errorMessage : undefined
                },
                c,
                400
            );
        }

        // HOS-1061: same unique-violation handling as the two branches above.
        const uniqueViolation = buildUniqueViolationErrorPayload(errorMessage, 'record');
        if (uniqueViolation) {
            return createErrorResponse(uniqueViolation, c, 409);
        }

        // Check for validation errors
        if (errorMessage.includes('validation') || errorMessage.includes('Invalid')) {
            return createErrorResponse(
                {
                    code: 'VALIDATION_ERROR',
                    message: errorMessage,
                    details: env.HOSPEDA_API_DEBUG_ERRORS ? errorMessage : undefined
                },
                c,
                400
            );
        }
    }

    return createErrorResponse(
        {
            code: 'UNKNOWN_ERROR',
            message: 'An unknown error occurred'
        },
        c,
        500
    );
};

/**
 * Handles an error thrown by a route handler: builds the response (see
 * {@link buildRouteErrorResponse}) and reports it to Sentry when it answers a
 * 5xx (HOS-3617, rule R6 of `apps/api/docs/error-contract.md`).
 *
 * @param error - Whatever the handler threw.
 * @param c - The Hono request context.
 * @returns The formatted error response.
 */
export const handleRouteError = (error: unknown, c: Context) => {
    const response = buildRouteErrorResponse(error, c);
    // Some callers stub `c.json` in tests, so the status may be missing.
    const status = (response as { readonly status?: number } | undefined)?.status;
    captureServerError({ error, status, c });
    return response;
};

/**
 * Interface for bulk operation result
 */
export interface BulkResultItem {
    id: string;
    success: boolean;
    error?: {
        code: string;
        message: string;
    };
}

/**
 * Interface for bulk response structure
 */
export interface BulkResponse {
    success: true;
    data: {
        results: BulkResultItem[];
        summary: {
            total: number;
            succeeded: number;
            failed: number;
        };
    };
    metadata: {
        timestamp: string;
        requestId: string;
    };
}

/**
 * Helper function to create bulk operation responses
 * Used for batch create/update/delete operations
 * @param results - Array of bulk operation results
 * @param c - Hono context
 * @param statusCode - HTTP status code (default 200)
 */
export const createBulkResponse = (results: BulkResultItem[], c: Context, statusCode = 200) => {
    const succeeded = results.filter((r) => r.success).length;
    const failed = results.length - succeeded;

    const response: BulkResponse = {
        success: true,
        data: {
            results,
            summary: {
                total: results.length,
                succeeded,
                failed
            }
        },
        metadata: {
            timestamp: new Date().toISOString(),
            requestId: c.get('requestId') || 'unknown'
        }
    };

    return c.json(response, statusCode as 200 | 207);
};

/**
 * Interface for accepted (async) response structure
 */
export interface AcceptedResponse {
    success: true;
    data: {
        taskId: string;
        status: 'pending';
        message: string;
    };
    metadata: {
        timestamp: string;
        requestId: string;
    };
}

/**
 * Helper function to create accepted responses for async operations
 * Returns HTTP 202 Accepted with a task ID for tracking
 * @param taskId - Unique identifier for the async task
 * @param c - Hono context
 * @param message - Optional message describing the async operation
 */
export const createAcceptedResponse = (
    taskId: string,
    c: Context,
    message = 'Request accepted for processing'
) => {
    const response: AcceptedResponse = {
        success: true,
        data: {
            taskId,
            status: 'pending',
            message
        },
        metadata: {
            timestamp: new Date().toISOString(),
            requestId: c.get('requestId') || 'unknown'
        }
    };

    return c.json(response, 202);
};

/**
 * Helper function to create no content responses
 * Returns HTTP 204 No Content
 * Used for successful delete operations or updates that don't return data
 * @param c - Hono context
 */
export const createNoContentResponse = (c: Context) => {
    return c.body(null, 204);
};

/**
 * Helper function to throw ServiceError from service result
 * Provides a clean, consistent way to handle service errors in route handlers
 *
 * @example
 * ```ts
 * const result = await service.findById(id);
 * throwIfError(result);
 * return result.data;
 * ```
 *
 * @param result - Service result with potential error
 * @throws ServiceError if result contains an error
 */
export const throwIfError = <T>(result: {
    error?: { code: ServiceErrorCode; message: string };
    data?: T;
}): asserts result is { data: T; error?: undefined } => {
    if (result.error) {
        throw new ServiceError(result.error.code, result.error.message);
    }
};

/**
 * Helper function to throw ServiceError from service result, with custom error message
 *
 * @example
 * ```ts
 * const result = await service.findById(id);
 * throwIfErrorWithMessage(result, 'Accommodation not found');
 * return result.data;
 * ```
 *
 * @param result - Service result with potential error
 * @param customMessage - Custom message to use in the error
 * @throws ServiceError if result contains an error
 */
export const throwIfErrorWithMessage = <T>(
    result: { error?: { code: ServiceErrorCode; message: string }; data?: T },
    customMessage: string
): asserts result is { data: T; error?: undefined } => {
    if (result.error) {
        throw new ServiceError(result.error.code, customMessage);
    }
};
