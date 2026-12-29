import { DbError } from '@repo/db/utils';
import { ServiceErrorCode } from '@repo/schemas';
import type { ErrorLogLevel } from '@repo/service-core';
import { resolveErrorLogLevel, ServiceError } from '@repo/service-core';
/**
 * Response formatting middleware
 * Ensures consistent response format across the API
 */
import type { Context, MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type {
    ApiErrorResponse,
    ApiResponse,
    ApiSuccessResponse,
    PaginationData
} from '../schemas/response-schemas';
import { captureServerError } from '../utils/capture-server-error';
import { buildConstraintViolationResponse } from '../utils/constraint-violation';
import { readEntitlementCause } from '../utils/entitlement-cause';
import { env, getResponseConfig } from '../utils/env';
import { resolveErrorCodeForStatus, resolveServiceErrorOverride } from '../utils/http-error-codes';
import { resolveHttpStatusLogLevel } from '../utils/http-status-log-level';
import { apiLogger } from '../utils/logger';
import { redactSecretPaths } from '../utils/redact-secret-path';
import { RefinedBodyValidationError } from '../utils/refined-body';
import { maskServerErrorPayload, shouldMaskServerError } from '../utils/server-error-masking';

/**
 * Centralized mapping from ServiceErrorCode to HTTP status codes
 * This ensures consistent HTTP responses across the API
 */
const ERROR_CODE_TO_HTTP: Record<ServiceErrorCode, number> = {
    [ServiceErrorCode.VALIDATION_ERROR]: 400,
    [ServiceErrorCode.INVALID_PAGINATION_PARAMS]: 400,
    [ServiceErrorCode.UNAUTHORIZED]: 401,
    [ServiceErrorCode.FORBIDDEN]: 403,
    [ServiceErrorCode.EMAIL_NOT_VERIFIED]: 403,
    [ServiceErrorCode.NOT_FOUND]: 404,
    [ServiceErrorCode.FAQ_DRAFT_NOT_ELIGIBLE]: 409,
    [ServiceErrorCode.ALREADY_EXISTS]: 409,
    [ServiceErrorCode.INTERNAL_ERROR]: 500,
    [ServiceErrorCode.NOT_IMPLEMENTED]: 501,
    [ServiceErrorCode.SERVICE_UNAVAILABLE]: 503,
    [ServiceErrorCode.CONFIGURATION_ERROR]: 500,
    [ServiceErrorCode.QUOTA_EXCEEDED]: 429,
    [ServiceErrorCode.LIMIT_REACHED]: 403,
    [ServiceErrorCode.ENTITLEMENT_REQUIRED]: 403,
    [ServiceErrorCode.PROVIDER_ERROR]: 502,
    [ServiceErrorCode.PROVIDER_RATE_LIMITED]: 503,
    [ServiceErrorCode.PROVIDER_TIMEOUT]: 504,
    [ServiceErrorCode.PLAN_DISABLED]: 410,
    [ServiceErrorCode.GONE]: 410,
    // Change-password: current-password mismatch (HOS-612)
    [ServiceErrorCode.PASSWORD_INCORRECT]: 400,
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
    // Admin-paused self-service signups (platform_settings['billing.paidSignupsFreeze'], HOS-1749)
    [ServiceErrorCode.NEW_PAID_SIGNUPS_FROZEN]: 409,
    [ServiceErrorCode.ADDON_PURCHASES_FROZEN]: 409,
    // Provider trade catalog: deleting a group/category still in use (HOS-919)
    [ServiceErrorCode.CATEGORY_IN_USE]: 409,
    // Partner type catalog: deactivating/deleting a type partners still use (HOS-2336)
    [ServiceErrorCode.PARTNER_TYPE_IN_USE]: 409,
    // WhatsApp link review already resolved or superseded (HOS-2939)
    [ServiceErrorCode.LINK_REVIEW_NOT_PENDING]: 409,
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
    [ServiceErrorCode.CONVERSION_CURRENCY_MISMATCH]: 422,
    // Admin calendar retry over a soft-disconnected connection (HOS-3819)
    [ServiceErrorCode.CALENDAR_CONNECTION_INACTIVE]: 409
};

/**
 * Formats a successful response with consistent structure
 */
const formatSuccessResponse = <T>(
    data: T,
    _status = 200,
    pagination?: PaginationData,
    requestId?: string
): ApiResponse<T> => {
    const responseConfig = getResponseConfig();
    const response: ApiResponse<T> = {
        success: true,
        data
    };

    // Add metadata if enabled
    if (responseConfig.includeMetadata) {
        response.metadata = {
            timestamp: new Date().toISOString()
        };

        if (responseConfig.includeVersion) {
            response.metadata.version = responseConfig.apiVersion;
        }

        if (requestId && responseConfig.includeRequestId) {
            response.metadata.requestId = requestId;
        }

        if (pagination) {
            response.metadata.pagination = pagination;
        }
    }

    return response;
};

/**
 * Formats an error response with consistent structure.
 *
 * `reason` is the finer-grained, machine-readable discriminator that sits
 * alongside `code` — e.g. `code: 'ENTITLEMENT_REQUIRED'` + `reason:
 * 'TRIAL_EXPIRED'`. The web client prefers it over `code` when resolving the
 * localized copy (`translateApiError`'s reason → code → status chain), so a
 * single code can render cause-specific messages. Emitted only when present.
 */
const formatErrorResponse = (
    code: string,
    message: string,
    _status = 500,
    details?: unknown,
    requestId?: string,
    reason?: string
): ApiResponse => {
    const responseConfig = getResponseConfig();
    const response: ApiResponse = {
        success: false,
        error: {
            code,
            message,
            ...(reason ? { reason } : {}),
            ...(details ? { details: details } : {})
        }
    };

    // Add metadata if enabled
    if (responseConfig.includeMetadata) {
        response.metadata = {
            timestamp: new Date().toISOString()
        };

        if (responseConfig.includeVersion) {
            response.metadata.version = responseConfig.apiVersion;
        }

        if (requestId && responseConfig.includeRequestId) {
            response.metadata.requestId = requestId;
        }
    }

    return response;
};

/**
 * Helper function to add headers to responses
 */
const addResponseHeaders = (c: Context): Record<string, string> => {
    const responseConfig = getResponseConfig();
    const headers: Record<string, string> = {};

    if (responseConfig.includeVersion) {
        headers['X-API-Version'] = responseConfig.apiVersion;
    }

    if (responseConfig.includeRequestId) {
        const requestId = c.get('requestId');
        if (requestId) {
            headers['X-Request-ID'] = requestId;
        }
    }

    // Preserve existing CORS headers
    const existingCorsHeaders = [
        'Access-Control-Allow-Origin',
        'Access-Control-Allow-Methods',
        'Access-Control-Allow-Headers',
        'Access-Control-Allow-Credentials',
        'Access-Control-Max-Age'
    ];

    for (const corsHeader of existingCorsHeaders) {
        const existingValue = c.res.headers.get(corsHeader);
        if (existingValue) {
            headers[corsHeader] = existingValue;
        }
    }

    return headers;
};

/**
 * Response formatting middleware
 * Ensures all API responses follow a consistent format
 */
export const responseFormattingMiddleware: MiddlewareHandler = async (c, next) => {
    const responseConfig = getResponseConfig();
    if (!responseConfig.formatEnabled) {
        await next();
        return;
    }

    // Skip response formatting for documentation routes
    // These routes need to return raw content (HTML, JSON spec, etc.)
    if (c.req.path.startsWith('/docs/')) {
        await next();
        return;
    }

    // Store the original json method
    const originalJson = c.json.bind(c);

    // Override the json method to format responses
    // biome-ignore lint/suspicious/noExplicitAny: Middleware override requires any
    c.json = (data: any, status?: any, headers?: any) => {
        // If the response is already formatted (has success property), return as is
        if (data && typeof data === 'object' && 'success' in data) {
            return originalJson(data, status, headers);
        }

        // Only format successful responses (2xx status codes)
        const statusCode = status || 200;
        if (statusCode >= 400) {
            // Let error responses pass through without formatting
            return originalJson(data, status, headers);
        }

        // Format the response
        const requestId = c.get('requestId');
        const formattedResponse = formatSuccessResponse(data, statusCode, undefined, requestId);

        // Merge headers
        const responseHeaders = addResponseHeaders(c);
        const mergedHeaders = { ...responseHeaders, ...headers };

        return originalJson(formattedResponse, status, mergedHeaders);
    };

    await next();
};

/**
 * Helper function to create formatted error responses
 * Can be used directly in route handlers
 */
export const createErrorResponse = (
    code: string,
    message: string,
    status = 500,
    details?: unknown
): ApiErrorResponse => {
    return formatErrorResponse(code, message, status, details) as ApiErrorResponse;
};

/**
 * Helper function to create formatted success responses
 * Can be used directly in route handlers
 */
export const createSuccessResponse = <T>(
    data: T,
    status = 200,
    pagination?: PaginationData
): ApiSuccessResponse<T> => {
    return formatSuccessResponse(data, status, pagination) as ApiSuccessResponse<T>;
};

/**
 * Helper function to send formatted responses with headers
 * Can be used directly in route handlers
 */
export const sendFormattedResponse = <T>(
    c: Context,
    data: T,
    status = 200,
    pagination?: PaginationData
) => {
    const requestId = c.get('requestId');
    const response = formatSuccessResponse(data, status, pagination, requestId);
    const headers = addResponseHeaders(c);

    return c.json(response, status as ContentfulStatusCode, headers);
};

/**
 * Gets HTTP status code from ServiceErrorCode using the centralized mapping
 * @param code - The ServiceErrorCode
 * @returns The corresponding HTTP status code
 */
const getHttpStatusFromErrorCode = (code: ServiceErrorCode): number => {
    return ERROR_CODE_TO_HTTP[code] ?? 500;
};

/**
 * Returns true when an error originates from `pg` pool exhaustion.
 *
 * The `pg` package throws a plain `Error` (no subclass, no `.code` property)
 * for two distinct pool-exhaustion scenarios:
 *
 * 1. **Pool timeout** — `connectionTimeoutMillis` elapsed before a free
 *    slot became available:
 *    `"timeout exceeded when trying to connect"`
 *
 * 2. **Postgres max_connections** — the database server itself refuses
 *    the connection attempt:
 *    `"sorry, too many clients already"`
 *
 * These are transient infrastructure conditions that should be surfaced as
 * 503 (Service Unavailable) so that upstream load balancers and clients know
 * to retry rather than treat the response as a permanent application bug.
 */
function isDbPoolExhausted(error: Error): boolean {
    const msg = error.message.toLowerCase();
    return (
        msg.includes('timeout exceeded when trying to connect') ||
        msg.includes('sorry, too many clients already') ||
        msg.includes('connection timeout') ||
        msg.includes('pool is draining')
    );
}

/**
 * Creates an error handler for Hono app.onError()
 * This is the preferred way to handle errors in Hono
 *
 * Error handling priority:
 * 1. ServiceError (from @repo/service-core) - uses code property for HTTP status
 * 2. HTTPException (from Hono) - uses status property
 * 3. PostgreSQL constraint violation - returns 409 / 400
 * 4. SyntaxError (JSON parsing) - returns 400
 * 5. DB pool exhaustion - returns 503
 * 6. All other errors - returns 500
 */
export const createErrorHandler = () => {
    return (error: Error, c: Context) => {
        // Get response configuration
        const responseConfig = getResponseConfig();

        // HOS-1174: resolved up front because it feeds BOTH the log level and
        // the status chain below. Without this branch a `DbError` carrying
        // SQLSTATE 23505 that reaches `app.onError` — from a hand-rolled route
        // or a middleware write, i.e. anything not going through one of the 13
        // route factories — fell through to the default 500 INTERNAL_ERROR,
        // while the identical error answered 409 on the `handleRouteError`
        // path. That asymmetry is what the R4 twin-formatter rule in
        // `apps/api/docs/error-contract.md` forbids, and it has already drifted
        // twice (HOS-283, H-105).
        //
        // Gated on the two typed branches NOT matching, because they outrank it
        // in the chain below and this value also picks the log level. Without
        // that gate the level would be decided by a branch that never answers:
        // `extractPostgresErrorCause` follows `ServiceError.details`, where
        // `BaseService` stores the original caught value, so a `ServiceError`
        // wrapping a driver 23505 yields a constraint violation here while
        // Priority 1 still answers 500 INTERNAL_ERROR — and that 500 would then
        // be logged at `warn`, losing its stack (emitted only at `error` level)
        // and dropping out of the ERROR stream, while `handleRouteError` logged
        // the same error at `error`. The body was never affected, so R4 held;
        // the regression would have been in observability.
        const isTypedBranch = error instanceof ServiceError || error instanceof HTTPException;
        const constraintViolation = isTypedBranch
            ? null
            : buildConstraintViolationResponse(
                  error,
                  error instanceof DbError ? error.entity : 'record'
              );

        // Log the error for debugging. EXPECTED outcomes (401/403/404) are not
        // application faults: emit them at a reduced level without a stack trace
        // so they don't flood the error stream (HOS-109 / OQ-1). Real faults keep
        // `error` + the full stack. `HTTPException` (e.g. the auth guard's raw
        // 401/403, which never carries a ServiceErrorCode) is leveled separately
        // via its HTTP status. A constraint violation is an EXPECTED outcome
        // too — see the matching note in `handleRouteError` (HOS-1174).
        const logLevel: ErrorLogLevel = constraintViolation
            ? 'warn'
            : error instanceof ServiceError
              ? resolveErrorLogLevel(error.code)
              : error instanceof HTTPException
                ? resolveHttpStatusLogLevel(error.status)
                : resolveErrorLogLevel(undefined);
        apiLogger[logLevel](
            `Caught error in ${c.req.method} ${redactSecretPaths({ value: c.req.path })}: [${error.name}] ${error.message}`
        );
        if (logLevel === 'error' && error.stack) {
            apiLogger.error(`📋 Stack: ${error.stack}`);
        }

        if (!responseConfig.formatEnabled) {
            throw error; // Let Hono handle it
        }

        // HOS-607: kept in sync with the identical branch in `handleRouteError`
        // (utils/response-helpers.ts) per the R4 twin-formatter rule
        // (docs/error-contract.md) — this error only reaches THIS handler if a
        // future caller of `parseRefinedBody` lets it bubble past the route
        // factory's own try/catch instead of through `handleRouteError`.
        if (error instanceof RefinedBodyValidationError) {
            const { validation } = error;
            const headers = addResponseHeaders(c);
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
                400,
                headers
            );
        }

        let errorCode: string;
        let errorMessage: string;
        let statusCode: number;
        let errorDetails: unknown;
        let errorReason: string | undefined;

        // Priority 1: ServiceError from service layer (preferred)
        // Use instanceof for type-safe error detection
        if (error instanceof ServiceError) {
            const override = resolveServiceErrorOverride(error);
            errorCode = override?.code ?? error.code;
            errorMessage = error.message;
            statusCode = override?.statusCode ?? getHttpStatusFromErrorCode(error.code);
            errorDetails = error.details;
            // `ServiceError`'s 4th constructor arg is documented as "emitted
            // unconditionally in API error responses", and ~113 call sites pass
            // it — but only `handleRouteError` (utils/response-helpers.ts, the
            // formatter every route-factory route lands in) actually emitted it.
            // Errors that reach THIS handler instead — thrown from middleware or
            // a hand-rolled route — silently dropped it. Forwarding it here makes
            // the contract hold on both paths (HOS-283).
            errorReason = error.reason;
        }
        // Priority 2: Hono HTTPException
        else if (error instanceof HTTPException) {
            statusCode = error.status;
            errorMessage = error.message;

            // Map HTTP status to ServiceErrorCode through the SHARED table in
            // `utils/http-error-codes.ts`, which `handleRouteError`
            // (utils/response-helpers.ts) reads too. The if/else chain this
            // replaces was one of two hand-maintained copies, and the statuses
            // it omitted — 410, 422, 429, 502, 503, 504 — all reached the
            // client as INTERNAL_ERROR (H-105).
            errorCode = resolveErrorCodeForStatus(statusCode);

            if (statusCode === 402) {
                // A 402 is a business gate (expired trial, no active plan, no
                // billing account), NOT a server fault. Beyond the code, it
                // carries a cause-specific `reason` so the client can send the
                // user to the right remedy rather than to the generic plan copy
                // (HOS-283).
                const cause = readEntitlementCause(error);
                errorReason = cause.reason;
                errorDetails = cause.details;
            }
        }
        // Priority 3: a PostgreSQL constraint violation reported by the driver
        // (HOS-1174). Placed after the two typed branches so an explicit
        // ServiceError/HTTPException still wins, and before the generic ones so
        // a 23505 can never reach the 500 default.
        else if (constraintViolation) {
            errorCode = constraintViolation.payload.code as ServiceErrorCode;
            errorMessage = constraintViolation.payload.message;
            statusCode = constraintViolation.status;
            errorDetails = constraintViolation.payload.details;
            errorReason = constraintViolation.payload.reason;
        }
        // Priority 4: JSON parsing errors
        else if (
            error instanceof SyntaxError &&
            (error.message.includes('JSON') || error.message.includes('Unexpected'))
        ) {
            errorCode = ServiceErrorCode.VALIDATION_ERROR;
            errorMessage = 'Invalid JSON format in request body';
            statusCode = 400;
        }
        // Priority 4b: Legacy error.name based detection (for backwards compatibility)
        else if (error.name === 'ValidationError') {
            errorCode = ServiceErrorCode.VALIDATION_ERROR;
            errorMessage = error.message;
            statusCode = 400;
        } else if (error.name === 'UnauthorizedError') {
            errorCode = ServiceErrorCode.UNAUTHORIZED;
            errorMessage = error.message;
            statusCode = 401;
        } else if (error.name === 'ForbiddenError') {
            errorCode = ServiceErrorCode.FORBIDDEN;
            errorMessage = error.message;
            statusCode = 403;
        } else if (error.name === 'NotFoundError') {
            errorCode = ServiceErrorCode.NOT_FOUND;
            errorMessage = error.message;
            statusCode = 404;
        }
        // Priority 5: DB connection pool exhaustion — maps to 503 Service Unavailable.
        // The `pg` pool throws a plain Error (not a subclass) with recognisable messages
        // when it cannot acquire a connection within connectionTimeoutMillis:
        //   - "timeout exceeded when trying to connect" (node-postgres pool timeout)
        //   - "sorry, too many clients already"          (Postgres max_connections hit)
        // These are transient infrastructure conditions; returning 500 would mask them
        // as application bugs. 503 signals the load balancer / client to retry.
        else if (isDbPoolExhausted(error)) {
            errorCode = ServiceErrorCode.SERVICE_UNAVAILABLE;
            errorMessage = 'Database temporarily unavailable — please retry';
            statusCode = 503;
        }
        // Priority 6: Default to internal error
        else {
            errorCode = ServiceErrorCode.INTERNAL_ERROR;
            errorMessage = responseConfig.errorMessage;
            statusCode = 500;
        }

        // HOS-2296: whatever ends up >= 500 never echoes the error's own message
        // or details, in ANY environment (it used to be production only, so staging
        // and dev leaked what production hid). Same rule, same helper as
        // `handleRouteError`; the real error was logged above.
        // HOSPEDA_API_DEBUG_ERRORS=true lifts it (the env schema refuses that
        // flag in production).
        const { message: safeMessage, details: safeDetails } = maskServerErrorPayload({
            statusCode,
            debugErrors: env.HOSPEDA_API_DEBUG_ERRORS,
            genericMessage: responseConfig.errorMessage,
            payload: { message: errorMessage, details: errorDetails }
        });
        // `reason` is masked on the same terms here: it names an internal failure
        // mode (`BULLMQ_NOT_CONFIGURED`, ...), so leaving it on a masked 5xx would
        // hand back exactly what the masking hides.
        const safeReason = shouldMaskServerError({
            statusCode,
            debugErrors: env.HOSPEDA_API_DEBUG_ERRORS
        })
            ? undefined
            : errorReason;

        const requestId = c.get('requestId');
        const formattedError = formatErrorResponse(
            errorCode,
            safeMessage,
            statusCode,
            safeDetails,
            requestId,
            safeReason
        );

        // Add response headers (includes preserved CORS headers)
        const headers = addResponseHeaders(c);

        // Emit Retry-After for rate-limited provider responses (SPEC-149 Part B).
        // The helper sets retryAfter in ServiceError.details when MP returns 429.
        // Clients must honour this header and back off before retrying — there is
        // no server-side automatic retry (idempotency cache has no in-flight lock).
        if (
            errorCode === ServiceErrorCode.PROVIDER_RATE_LIMITED &&
            errorDetails !== null &&
            typeof errorDetails === 'object' &&
            'retryAfter' in (errorDetails as Record<string, unknown>) &&
            typeof (errorDetails as Record<string, unknown>).retryAfter === 'number'
        ) {
            headers['Retry-After'] = String(
                (errorDetails as Record<string, unknown>).retryAfter as number
            );
        }

        // HOS-3617: same rule as `handleRouteError`, with the original error.
        captureServerError({ error, status: statusCode, c });

        return c.json(formattedError, statusCode as ContentfulStatusCode, headers);
    };
};
