/**
 * Sentry scrubbing of credentials carried in a request path (HOS-2754).
 *
 * Sentry's HTTP instrumentation names server transactions after the concrete
 * URL and records it on spans and breadcrumbs (`http.target`, `url.path`,
 * `url.full`...). For a route that authenticates with a secret in its path
 * (see `utils/redact-secret-path.ts`) that would ship the secret to Sentry, so
 * every event, transaction and breadcrumb passes through here before it leaves
 * the process. Matching is anchored on the registered route templates, so any
 * other text is left untouched.
 *
 * @module lib/sentry-secret-path-scrub
 */

import type { Breadcrumb, Event } from '@sentry/node';
import { redactSecretPaths } from '../utils/redact-secret-path';

const scrubString = (value: string): string => redactSecretPaths({ value });

/**
 * Returns a copy of `record` whose top-level string values are scrubbed. Non
 * string values are kept as they are; secrets in a URL are always strings.
 */
const scrubRecord = <T extends Record<string, unknown>>(record: T): T => {
    const scrubbed: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
        scrubbed[key] = typeof value === 'string' ? scrubString(value) : value;
    }
    return scrubbed as T;
};

/**
 * Scrubs secret path segments from one breadcrumb (its message and the string
 * values of its data, where HTTP breadcrumbs keep the URL).
 *
 * @param breadcrumb - The breadcrumb to scrub. Mutated and returned.
 * @returns The same breadcrumb, scrubbed.
 */
export function scrubSecretPathsFromBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
    if (typeof breadcrumb.message === 'string') {
        breadcrumb.message = scrubString(breadcrumb.message);
    }
    if (breadcrumb.data) {
        breadcrumb.data = scrubRecord(breadcrumb.data);
    }
    return breadcrumb;
}

/**
 * Scrubs secret path segments from a Sentry error or transaction event: the
 * transaction name, the message, the request URL, the breadcrumbs, the spans
 * (description and data) and the string values of every context.
 *
 * @param event - The event to scrub. Mutated and returned.
 * @returns The same event, scrubbed.
 */
export function scrubSecretPathsFromEvent<T extends Event>(event: T): T {
    if (typeof event.transaction === 'string') {
        event.transaction = scrubString(event.transaction);
    }
    if (typeof event.message === 'string') {
        event.message = scrubString(event.message);
    }
    if (event.request && typeof event.request.url === 'string') {
        event.request.url = scrubString(event.request.url);
    }
    if (event.breadcrumbs) {
        event.breadcrumbs = event.breadcrumbs.map(scrubSecretPathsFromBreadcrumb);
    }
    if (event.spans) {
        for (const span of event.spans) {
            if (typeof span.description === 'string') {
                span.description = scrubString(span.description);
            }
            if (span.data) {
                span.data = scrubRecord(span.data);
            }
        }
    }
    if (event.contexts) {
        for (const [name, context] of Object.entries(event.contexts)) {
            if (!context) continue;
            const scrubbedContext = scrubRecord(context);
            const data = (context as { data?: unknown }).data;
            if (data && typeof data === 'object') {
                (scrubbedContext as { data?: unknown }).data = scrubRecord(
                    data as Record<string, unknown>
                );
            }
            event.contexts[name] = scrubbedContext;
        }
    }
    return event;
}
