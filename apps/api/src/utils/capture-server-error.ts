/**
 * Reports a 5xx answer to Sentry (HOS-3617).
 *
 * Hono hands a route error to `app.onError` and the route factories catch their
 * own, so the `catch` in `sentryMiddleware` never sees either. The two error
 * formatters are therefore the only place where every thrown 5xx passes, and
 * both call this helper with the ORIGINAL error: Sentry marks the object it has
 * already captured, so a route that reported it first does not produce a second
 * event.
 *
 * Do NOT call it from `createErrorResponse`: routes that capture by hand (media
 * uploads) answer through that function and would be reported twice.
 *
 * @module utils/capture-server-error
 */

import * as Sentry from '@sentry/node';
import type { Context } from 'hono';
import { apiLogger } from './logger';
import { redactSecretPaths } from './redact-secret-path';

/** Not implemented is a deliberate answer, not a fault. */
const NOT_IMPLEMENTED_STATUS = 501;

/** Transient unavailability (pool exhausted, provider timeout): reported as a warning. */
const WARNING_STATUSES: ReadonlySet<number> = new Set([503, 504]);

/** Input of {@link captureServerError}. */
export interface CaptureServerErrorInput {
    /** The value that was thrown, unwrapped. */
    readonly error: unknown;
    /** Final HTTP status of the answer. `undefined` (a stubbed response) reports nothing. */
    readonly status: number | undefined;
    /** The request context, for the method and the path. */
    readonly c: Context;
}

/** Reads `message` off an error-like object, or describes the thrown value. */
const describeThrownValue = (value: unknown): string => {
    if (typeof value === 'object' && value !== null) {
        return 'message' in value ? String(value.message) : 'Non-Error object thrown';
    }
    return String(value);
};

/** Reads a string `code` (`ServiceErrorCode`, `ECONNREFUSED`, SQLSTATE...) when there is one. */
const readErrorCode = (error: unknown): string | undefined => {
    if (typeof error !== 'object' || error === null || !('code' in error)) {
        return undefined;
    }
    return typeof error.code === 'string' && error.code.length > 0 ? error.code : undefined;
};

/**
 * Sends one Sentry event for a server error, at the level its status deserves.
 *
 * | Status | Event |
 * |---|---|
 * | below 500, 501 | none |
 * | 503, 504 | `warning` |
 * | any other 5xx | `error` |
 *
 * Never throws: a Sentry failure must not change the answer the client gets.
 *
 * @param input - The thrown value, the final status and the request context.
 */
export const captureServerError = ({ error, status, c }: CaptureServerErrorInput): void => {
    if (status === undefined || status < 500 || status === NOT_IMPLEMENTED_STATUS) {
        return;
    }

    try {
        const errorCode = readErrorCode(error);
        Sentry.captureException(
            error instanceof Error ? error : new Error(describeThrownValue(error)),
            {
                level: WARNING_STATUSES.has(status) ? 'warning' : 'error',
                tags: {
                    http_status: String(status),
                    http_method: c.req.method,
                    ...(errorCode ? { error_code: errorCode } : {})
                },
                contexts: {
                    http_error: { status, path: redactSecretPaths({ value: c.req.path }) }
                }
            }
        );
    } catch (captureError) {
        apiLogger.warn({
            message: 'Could not report a server error to Sentry',
            error: captureError instanceof Error ? captureError.message : String(captureError)
        });
    }
};
