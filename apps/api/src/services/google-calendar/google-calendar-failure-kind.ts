/**
 * Classifies a failed Calendar API call by what would fix it (HOS-4604).
 *
 * A `403` does not always mean the host revoked the grant: Google also answers
 * it for usage limits and for problems in our own Google Cloud project, and
 * neither is fixed by reconnecting.
 *
 * @see https://developers.google.com/workspace/calendar/api/guides/errors
 * @module services/google-calendar/google-calendar-failure-kind
 */

import type { GoogleCalendarApiError } from './google-calendar-client.js';

/** Usage-limit reasons; worth retrying later. */
const RATE_LIMIT_REASONS: ReadonlySet<string> = new Set([
    'rateLimitExceeded',
    'userRateLimitExceeded',
    'quotaExceeded',
    'dailyLimitExceeded'
]);

/**
 * Reasons caused by our project's configuration: the legacy
 * `accessNotConfigured` and the `google.api.ErrorReason` values that replace it.
 * `ACCESS_TOKEN_SCOPE_INSUFFICIENT` is absent on purpose: a reconnect fixes it.
 *
 * @see https://github.com/googleapis/googleapis/blob/master/google/api/error_reason.proto
 */
const CONFIGURATION_REASONS: ReadonlySet<string> = new Set([
    'accessNotConfigured',
    'SERVICE_DISABLED',
    'BILLING_DISABLED',
    'CONSUMER_SUSPENDED',
    'CONSUMER_INVALID'
]);

/** Every `reason` of a Google error body, in both its old and new shapes. */
const readReasons = (body: Record<string, unknown> | undefined): readonly string[] => {
    const error = body?.error as { errors?: unknown; details?: unknown } | undefined;
    return [error?.errors, error?.details]
        .flatMap((list) => (Array.isArray(list) ? list : []))
        .map((entry) => (entry as { reason?: unknown } | null)?.reason)
        .filter((reason): reason is string => typeof reason === 'string');
};

/**
 * Maps a Calendar API error to the sync failure kind.
 *
 * @param input.error - The API error, with the parsed body Google returned.
 * @returns `transient` for a usage limit, `terminal` when only a reconnect fixes
 * it (lost access), `api` for everything else, our own configuration included.
 */
export const classifyCalendarApiFailure = (input: {
    readonly error: GoogleCalendarApiError;
}): 'terminal' | 'transient' | 'api' => {
    const { status, body } = input.error;
    if (status === 429) {
        return 'transient';
    }
    if (status === 401) {
        return 'terminal';
    }
    if (status !== 403) {
        return 'api';
    }
    const reasons = readReasons(body);
    const bodyStatus = (body?.error as { status?: unknown } | undefined)?.status;
    if (
        bodyStatus === 'RESOURCE_EXHAUSTED' ||
        reasons.some((reason) => RATE_LIMIT_REASONS.has(reason))
    ) {
        return 'transient';
    }
    return reasons.some((reason) => CONFIGURATION_REASONS.has(reason)) ? 'api' : 'terminal';
};
