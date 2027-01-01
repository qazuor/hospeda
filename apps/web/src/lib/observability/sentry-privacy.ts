/**
 * @file sentry-privacy.ts
 * @description Privacy policy shared by the browser and server Sentry configs
 * (HOS-1892, mirrors the API decision in `apps/api/src/lib/sentry.ts`).
 *
 * Sentry v11 replaced `sendDefaultPii` with `dataCollection`, and its defaults are
 * PERMISSIVE (cookies, request/response bodies, user info, URL query params).
 * Hospeda collects none of those. OAuth, magic-link and MercadoPago callbacks carry
 * `code`, `state`, `token`, `signature`... in the query string.
 *
 * This module has no `@sentry/*` import at all: `sentry.client.config.ts` is emitted in
 * every page head, and an import of the SDK here would put it back on the critical
 * path (HOS-369).
 */

/**
 * Request shape the scrubber reads and rewrites. Declared locally (not imported
 * from `@sentry/astro`) so this module has no reference to the SDK at all: the
 * HOS-369 static guard forbids any `@sentry/*` import in browser-reachable
 * modules, type-only or not.
 */
interface ScrubbableRequest {
    url?: string;
    headers?: Record<string, string>;
    query_string?: unknown;
}

/**
 * Header names/fragments never sent to Sentry (matched as substrings,
 * case-insensitive by the SDK).
 */
const DENIED_HEADER_FRAGMENTS: readonly string[] = [
    'authorization',
    'cookie',
    'token',
    'api-key',
    'apikey',
    'csrf',
    'forwarded',
    '-ip',
    'remote-',
    'via',
    '-user'
];

/**
 * Explicit Sentry v11 `dataCollection` policy for the web app (browser + server).
 * Exported so tests pin it.
 */
export const SENTRY_DATA_COLLECTION = {
    userInfo: false,
    cookies: false,
    httpHeaders: {
        request: { deny: [...DENIED_HEADER_FRAGMENTS] },
        response: { deny: [...DENIED_HEADER_FRAGMENTS, 'set-cookie'] }
    },
    httpBodies: [],
    // Empty allowlist: NO query param is collected.
    urlQueryParams: { allow: [] },
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    frameContextLines: 7
};

/** Header names removed (case-insensitively) by {@link scrubSentryEvent}. */
const SCRUBBED_HEADERS: readonly string[] = ['authorization', 'cookie', 'x-auth-token'];

/** Strips `?query` and `#fragment` from a URL string. */
function stripQueryAndFragment(url: string): string {
    const index = url.search(/[?#]/);
    return index === -1 ? url : url.slice(0, index);
}

/**
 * Strips `?query` and `#fragment` from any URL-ish string (absolute or a path).
 * Exported for the breadcrumb and span scrubbers and their tests.
 *
 * @param url - URL or path
 * @returns The same without query or fragment
 */
export function scrubSentryUrl(url: string): string {
    return stripQueryAndFragment(url);
}

/** Keys of a breadcrumb's `data` that hold a URL (navigation, fetch, xhr). */
const BREADCRUMB_URL_KEYS: readonly string[] = ['from', 'to', 'url'];

/** Breadcrumb shape the scrubber touches; declared locally for the same reason as the request. */
interface ScrubbableBreadcrumb {
    message?: string;
    data?: Record<string, unknown>;
}

/**
 * `beforeBreadcrumb` helper: a navigation, fetch or xhr breadcrumb names URLs
 * (`from`, `to`, `url`), and the personal stats link carries its token there
 * (`#acceso=`, or `?acceso=` from an old link). Any query or fragment goes.
 *
 * @param breadcrumb - The breadcrumb about to be recorded
 * @returns The same breadcrumb, scrubbed
 */
export function scrubSentryBreadcrumb<T extends ScrubbableBreadcrumb>(breadcrumb: T): T {
    if (breadcrumb.data) {
        const data: Record<string, unknown> = { ...breadcrumb.data };
        for (const key of BREADCRUMB_URL_KEYS) {
            const value = data[key];
            if (typeof value === 'string') data[key] = stripQueryAndFragment(value);
        }
        breadcrumb.data = data;
    }
    return breadcrumb;
}

/** Span attributes that hold a URL or a piece of one. */
const SPAN_URL_KEYS: readonly string[] = ['url', 'http.url', 'url.full', 'sentry.origin.url'];
/** Span attributes that hold only the query or the fragment: dropped, not stripped. */
const SPAN_QUERY_KEYS: readonly string[] = [
    'http.query',
    'http.fragment',
    'url.query',
    'url.fragment'
];

/** Span shape the scrubber touches. */
interface ScrubbableSpan {
    description?: string;
    data?: Record<string, unknown>;
}

/**
 * `beforeSendSpan` implementation: the description of an http span is
 * `GET https://host/path?query`, and its attributes repeat the full URL.
 *
 * @param span - The span about to be sent
 * @returns The same span, scrubbed
 */
export function scrubSentrySpan<T extends ScrubbableSpan>(span: T): T {
    if (typeof span.description === 'string') {
        span.description = span.description
            .split(' ')
            .map((part) => (/[?#]/.test(part) ? stripQueryAndFragment(part) : part))
            .join(' ');
    }
    if (span.data) {
        const data: Record<string, unknown> = { ...span.data };
        for (const key of SPAN_URL_KEYS) {
            const value = data[key];
            if (typeof value === 'string') data[key] = stripQueryAndFragment(value);
        }
        for (const key of SPAN_QUERY_KEYS) delete data[key];
        span.data = data;
    }
    return span;
}

/**
 * Pages whose URL carries a private link, an email or an auth token: no session
 * replay there (it records URLs). The whole `auth/` section is excluded, as the
 * Umami recorder does, because `reset-password` and `verify-email` carry a
 * single-use `?token=` and the rest are credential forms.
 *
 * Checked once, when the document loads (`sentry.client.config.ts`): a visit
 * that soft-navigates INTO one of these pages keeps recording. The token and
 * email pages are only ever reached with a full load (from an email link, or
 * `window.location.assign`), and form inputs are masked everywhere.
 */
const REPLAY_EXCLUDED_PATH =
    /^\/(?:es|en|pt)\/(?:acuerdo|estadisticas|newsletter\/confirma-tu-email|auth)(?:\/|$)/;

/**
 * True when session replay must not run on `pathname`. Replay stores every URL it
 * visits; the personal stats link holds its token there, the newsletter
 * confirmation page holds the subscriber's `?email=`, and the auth pages hold
 * reset and verification tokens.
 *
 * @param pathname - `location.pathname`
 */
export function isReplayExcludedPath(pathname: string): boolean {
    return REPLAY_EXCLUDED_PATH.test(pathname);
}

/**
 * `beforeSend` implementation shared by both configs. Removes credential headers
 * and, as defense in depth on top of `dataCollection.urlQueryParams`, any query
 * string / fragment from the request URL.
 *
 * @param event - The event about to be sent.
 * @returns The same event, scrubbed.
 */
export function scrubSentryEvent<T extends { request?: object }>(event: T): T {
    const spans = (event as { spans?: ScrubbableSpan[] }).spans;
    if (Array.isArray(spans)) spans.forEach(scrubSentrySpan);
    const request = event.request as ScrubbableRequest | undefined;
    if (!request) {
        return event;
    }

    const { query_string: _queryString, ...withoutQuery } = request;
    const headers = request.headers
        ? Object.fromEntries(
              Object.entries(request.headers).filter(
                  ([name]) => !SCRUBBED_HEADERS.includes(name.toLowerCase())
              )
          )
        : undefined;
    const scrubbed: ScrubbableRequest = {
        ...withoutQuery,
        ...(headers ? { headers } : {}),
        ...(typeof request.url === 'string' ? { url: stripQueryAndFragment(request.url) } : {})
    };
    event.request = scrubbed;
    return event;
}
