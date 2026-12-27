/**
 * Sentry scrubbing of credentials carried in a request path (HOS-2754).
 *
 * Sentry's HTTP instrumentation names server transactions after the concrete
 * URL and records it on spans and breadcrumbs (`http.target`, `url.path`,
 * `url.full`...). For a route that authenticates with a secret in its path
 * (see `utils/redact-secret-path.ts`) that would ship the secret to Sentry, so
 * every event, transaction and breadcrumb passes through here before it leaves
 * the process. Matching is anchored on the registered route templates, so any
 * other text is left untouched. The values of the search parameters are hidden
 * in the same pass (`redactSearchParams`).
 *
 * @module lib/sentry-secret-path-scrub
 */

import { redactSearchParams } from '@repo/utils';
import type { Breadcrumb, Event, NodeOptions } from '@sentry/node';
import { redactSecretPaths } from '../utils/redact-secret-path';

/** Header that carries the emailed receipt token (HOS-2765). */
const RECEIPT_TOKEN_HEADER = 'x-receipt-token';

/** Also hides what a person searched for, wherever a URL keeps its query (HOS-4222). */
const scrubString = (value: string): string =>
    redactSecretPaths({ value: redactSearchParams({ value }) });

/**
 * Deepest nesting walked. Sentry events are plain JSON a handful of levels
 * deep; the bound only guards against a pathological payload.
 */
const MAX_SCRUB_DEPTH = 12;

/**
 * Query-only fields have no route context, so route-scoped values cannot be scrubbed safely.
 *
 * They are dropped at any depth, including a plain `query` key outside request,
 * span or breadcrumb data: `extra`, `contexts` and `tags` are free-form, so a
 * query string attached there would leak if the match were narrowed by location.
 * Losing some diagnostics is the accepted cost.
 */
const QUERY_FIELD_NAMES = new Set(['query', 'query_string', 'http.query', 'url.query']);

/**
 * Scrubs every string reachable from `value`, in place for objects and arrays.
 * Non-plain objects (Dates, class instances) are left as they are.
 */
const scrubDeep = (value: unknown, depth: number, seen: WeakSet<object>): unknown => {
    if (typeof value === 'string') {
        return scrubString(value);
    }
    if (value === null || typeof value !== 'object' || depth > MAX_SCRUB_DEPTH) {
        return value;
    }
    if (seen.has(value)) {
        return value;
    }
    seen.add(value);
    if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
            value[index] = scrubDeep(value[index], depth + 1, seen);
        }
        return value;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
        return value;
    }
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
        if (QUERY_FIELD_NAMES.has(key.toLowerCase())) {
            delete record[key];
            continue;
        }
        // HOS-2765: a receipt credential header is redacted wherever an event keeps
        // headers (contexts, request, extra), whatever put it there.
        record[key] =
            key.toLowerCase() === RECEIPT_TOKEN_HEADER
                ? '[REDACTED]'
                : scrubDeep(record[key], depth + 1, seen);
    }
    return value;
};

/**
 * Scrubs secret path segments from one breadcrumb: its message and every string
 * in its data, where HTTP breadcrumbs keep the URL.
 *
 * @param breadcrumb - The breadcrumb to scrub. Mutated and returned.
 * @returns The same breadcrumb, scrubbed.
 */
export function scrubSecretPathsFromBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
    return scrubDeep(breadcrumb, 0, new WeakSet()) as Breadcrumb;
}

/**
 * Scrubs secret path segments from every string of a Sentry error or
 * transaction event: transaction name, message, request, exception values,
 * breadcrumbs, spans, contexts, tags and extra, at any nesting depth.
 *
 * Wired as `beforeSend` (through `applyBeforeSend`). Spans do not pass through
 * here: see {@link scrubSecretPathsFromSpan}.
 *
 * @param event - The event to scrub. Mutated and returned.
 * @returns The same event, scrubbed.
 */
export function scrubSecretPathsFromEvent<T extends Event>(event: T): T {
    return scrubDeep(event, 0, new WeakSet()) as T;
}

/** The span shape the installed SDK hands to `beforeSendSpan`. */
type SentSpan = Parameters<NonNullable<NodeOptions['beforeSendSpan']>>[0];

/**
 * Scrubs secret path segments from one performance span: its name and every
 * attribute (`url.path`, `url.full`, `http.target`, `sentry.segment.name`...).
 *
 * Wired as `beforeSendSpan`, which SDK v11 runs for every span, root included.
 * v11 streams spans by default (`traceLifecycle: 'stream'`), and in that mode
 * `beforeSendTransaction` is never called (HOS-3870).
 *
 * @param span - The span to scrub. Mutated and returned.
 * @returns The same span, scrubbed.
 */
export function scrubSecretPathsFromSpan(span: SentSpan): SentSpan {
    return scrubDeep(span, 0, new WeakSet()) as SentSpan;
}
