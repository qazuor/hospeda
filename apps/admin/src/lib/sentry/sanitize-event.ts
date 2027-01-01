/**
 * Last barrier before an event leaves for Sentry (HOS-3918).
 *
 * The SDK adds the page address, the transaction name and the breadcrumbs on its
 * own, and an API error carries what the server answered. All of that can hold a
 * name, an email or a token. What is known to be safe is kept; the rest is hidden.
 *
 * This module does not import `lib/errors`, which loads Sentry to report: an API
 * error is recognised by its name and its status.
 */

import type { ServiceErrorCode } from '@repo/schemas';
import type { Breadcrumb, BrowserOptions, ErrorEvent, EventHint } from '@sentry/react';
import type { ApiErrorCode } from '../errors/api-error';
import { KNOWN_SEGMENTS } from './route-segments';

/** What replaces every part of an address that is not a fixed route word. */
const HIDDEN_SEGMENT = ':x';

/**
 * The error codes of the panel and of the platform. Written out, and not read from
 * the enum, so this module does not load all of `@repo/schemas`; the type fails to
 * compile when a code is missing.
 */
const ERROR_CODES: Readonly<Record<ApiErrorCode | `${ServiceErrorCode}`, true>> = {
    ADDON_PURCHASES_FROZEN: true,
    ALREADY_EXISTS: true,
    BAD_REQUEST: true,
    BED_SALE_REQUIRES_HOTEL: true,
    CALENDAR_ALREADY_CONNECTED: true,
    CALENDAR_CONNECTION_INACTIVE: true,
    CALENDAR_SELF_IMPORT: true,
    CATEGORY_IN_USE: true,
    CONFIGURATION_ERROR: true,
    CONFLICT: true,
    CONVERSION_ADDRESS_MISMATCH: true,
    CONVERSION_ALREADY_APPLIED: true,
    CONVERSION_CURRENCY_MISMATCH: true,
    CONVERSION_NOT_ACCEPTED: true,
    CONVERSION_PLAN_REQUIRED: true,
    CONVERSION_SOURCES_INVALID: true,
    CONVERSION_STALE: true,
    DECLARATION_BLOCKED: true,
    DECLARATION_SUSPENDED: true,
    DERIVED_FROM_UNITS: true,
    EMAIL_NOT_VERIFIED: true,
    ENTITLEMENT_REQUIRED: true,
    FAMILY_HAS_NO_UNITS: true,
    FAMILY_INCOMPATIBLE_GROUPS: true,
    FAMILY_LOCKED: true,
    FAMILY_NOT_AVAILABLE: true,
    FAQ_DRAFT_NOT_ELIGIBLE: true,
    FORBIDDEN: true,
    GONE: true,
    HOST_NOT_FOUND: true,
    INTERNAL_ERROR: true,
    INVALID_PAGINATION_PARAMS: true,
    KEEP_SELECTION_INVALID: true,
    LAST_OPERATIVE_UNIT: true,
    LIMIT_REACHED: true,
    LINK_REVIEW_NOT_PENDING: true,
    LISTING_NOT_PUBLISHED: true,
    NEW_PAID_SIGNUPS_FROZEN: true,
    NOT_FOUND: true,
    NOT_IMPLEMENTED: true,
    NO_CONFIRMED_USAGE: true,
    PARTNER_TYPE_IN_USE: true,
    PASSWORD_INCORRECT: true,
    PLAN_DISABLED: true,
    PRICE_ALERT_NO_PRICE: true,
    PROVIDER_ERROR: true,
    PROVIDER_RATE_LIMITED: true,
    PROVIDER_REVOKED: true,
    PROVIDER_TIMEOUT: true,
    PUBLISHED_UNIT_REQUIREMENT: true,
    QUOTA_EXCEEDED: true,
    RATE_LIMITED: true,
    REVIEW_ALREADY_EXISTS: true,
    SANDBOX_ACCOUNT_READ_ONLY: true,
    SELF_REVIEW_FORBIDDEN: true,
    SELF_USAGE_FORBIDDEN: true,
    SERVICE_UNAVAILABLE: true,
    STALE_VERSION: true,
    TYPE_NOT_ALLOWED_FOR_FAMILY: true,
    UNAUTHORIZED: true,
    UNITS_WOULD_BE_DISCARDED: true,
    UNIT_COUNT_EXCEEDED: true,
    UNIT_CURRENCY_MISMATCH: true,
    UNIT_DATES_TAKEN: true,
    UNIT_GROUP_NOT_IN_LISTING: true,
    UNIT_HAS_FUTURE_OCCUPANCY: true,
    UNIT_INCOMPLETE: true,
    UNIT_NAME_TAKEN: true,
    UNIT_PHOTO_CANNOT_BE_COVER: true,
    UNIT_REQUIRED: true,
    UNKNOWN: true,
    USAGE_PENDING_EXISTS: true,
    VALIDATION_ERROR: true
};

const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set(Object.keys(ERROR_CODES));

const WEB_ADDRESS = /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s"'<>)]+/gi;
const EMAIL = /[^\s"'<>(),;:=/]+@[^\s"'<>(),;:=/]+\.[^\s"'<>(),;:=/]+/g;
/** Digits with the usual separators, never part of an id or a hash. */
const PHONE = /(?<![\w-])\+?\(?\d[\d\s().-]{7,20}\d(?![\w-])/g;

/** Texts browsers use for a request that got no answer. A lazy module is not one. */
const NETWORK_FAILURE =
    /^(?:failed to fetch(?! dynamically)|load failed|fetch failed|networkerror|network request failed|err_network)/i;

/** Keys whose value is an address. */
const ADDRESS_KEYS: ReadonlySet<string> = new Set([
    'url',
    'path',
    'pathname',
    'href',
    'from',
    'to',
    'referer',
    'referrer'
]);

/** Keys of an API error that repeat what the server or the person wrote. */
const API_CONTENT_KEYS: ReadonlySet<string> = new Set([
    'body',
    'details',
    'url',
    'message',
    'servermessage'
]);

/** Contexts the SDK fills with facts about the browser and the trace. */
const TECHNICAL_CONTEXTS: ReadonlySet<string> = new Set([
    'app',
    'browser',
    'culture',
    'device',
    'os',
    'react',
    'runtime'
]);

/** What is known of a failed request. */
export interface RequestFailure {
    readonly status: number;
    readonly method?: string;
    readonly url?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

const asText = (value: unknown): string | undefined =>
    typeof value === 'string' ? value : undefined;

/**
 * Turns an address into its route: no origin, credentials, query or fragment, and
 * every segment that is not a fixed route word becomes `:x`.
 *
 * @param path - An absolute or relative address.
 * @returns The route, always starting with `/`.
 *
 * @example
 * ```ts
 * toRouteTemplate('https://admin.test/clientes/usuarios/ana-perez?tab=x'); // '/clientes/usuarios/:x'
 * ```
 */
export function toRouteTemplate(path: string): string {
    const withoutOrigin = path.trim().replace(/^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/?#]*/i, '');
    const pathname = withoutOrigin.replace(/[?#].*$/s, '');
    const segments = pathname
        .split('/')
        .filter((segment) => segment !== '')
        .map((segment) => (KNOWN_SEGMENTS.has(segment) ? segment : HIDDEN_SEGMENT));
    return `/${segments.join('/')}`;
}

/**
 * Lets through only the error codes the platform defines. The code comes from the
 * server with a cast, so it can be any text.
 *
 * @param code - The code of an error.
 * @returns The same code, or `UNKNOWN`.
 */
export function toKnownErrorCode(code: unknown): string {
    return typeof code === 'string' && KNOWN_ERROR_CODES.has(code) ? code : 'UNKNOWN';
}

/** Hides web addresses, emails and phone numbers of a text. */
const maskText = (text: string): string =>
    text
        .replace(WEB_ADDRESS, '[dirección]')
        .replace(EMAIL, '[correo]')
        // A version such as `120.0.0.0` has the shape but not the digits.
        .replace(PHONE, (text) => (text.replace(/\D/g, '').length >= 8 ? '[teléfono]' : text));

/** Cleans a nested value of the extras or the contexts. */
function sanitizeValue(value: unknown, fromApi: boolean, depth = 0): unknown {
    if (typeof value === 'string') return maskText(value);
    if (!isRecord(value)) return value;
    if (depth > 6) return '[recortado]';
    if (Array.isArray(value)) return value.map((item) => sanitizeValue(item, fromApi, depth + 1));
    return sanitizeRecord(value, fromApi, depth + 1);
}

/** Cleans every field of an object, by the name of the field first. */
function sanitizeRecord(
    record: Readonly<Record<string, unknown>>,
    fromApi: boolean,
    depth = 0
): Record<string, unknown> {
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
        const name = key.toLowerCase();
        if (fromApi && API_CONTENT_KEYS.has(name)) continue;
        if (fromApi && (name === 'code' || name === 'errorcode')) {
            clean[key] = toKnownErrorCode(value);
        } else if (ADDRESS_KEYS.has(name) && typeof value === 'string') {
            clean[key] = toRouteTemplate(value);
        } else {
            clean[key] = sanitizeValue(value, fromApi, depth);
        }
    }
    return clean;
}

/**
 * Cleans one breadcrumb. Requests and navigation keep the method, the status and
 * the routes; everything else keeps only its category.
 *
 * @param breadcrumb - The breadcrumb as the SDK built it.
 * @returns The clean breadcrumb, or `null` to drop it (console).
 */
export function sanitizeBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
    const { category, type, level, timestamp, data } = breadcrumb;
    if (category === 'console') return null;

    const clean: Breadcrumb = { category, type, level, timestamp };
    if (!data || !category || !['fetch', 'xhr', 'navigation'].includes(category)) return clean;

    clean.data = {
        ...(typeof data.method === 'string' ? { method: data.method } : {}),
        ...(typeof data.status_code === 'number' ? { status_code: data.status_code } : {}),
        ...(typeof data.url === 'string' ? { url: toRouteTemplate(data.url) } : {}),
        ...(typeof data.from === 'string' ? { from: toRouteTemplate(data.from) } : {}),
        ...(typeof data.to === 'string' ? { to: toRouteTemplate(data.to) } : {})
    };
    return clean;
}

/** The last request that got no answer: a network error does not say which it was. */
function lastUnansweredRequest(event: ErrorEvent): Omit<RequestFailure, 'status'> {
    const request = [...(event.breadcrumbs ?? [])]
        .reverse()
        .find(
            ({ category, data }) =>
                (category === 'fetch' || category === 'xhr') &&
                isRecord(data) &&
                typeof data.status_code !== 'number'
        );
    return { method: asText(request?.data?.method), url: asText(request?.data?.url) };
}

/** Finds the API or network failure behind an event, if there is one. */
function findRequestFailure(event: ErrorEvent, hint?: EventHint): RequestFailure | null {
    let error: unknown = hint?.originalException;
    for (let depth = 0; depth < 6 && isRecord(error); depth++) {
        if (error.name === 'ApiError' && typeof error.status === 'number') {
            return {
                status: error.status,
                method: asText(error.method),
                url: asText(error.url)
            };
        }
        if (NETWORK_FAILURE.test(asText(error.message) ?? '')) {
            return { status: 0, ...lastUnansweredRequest(event) };
        }
        error = error.cause;
    }

    // `error-reporter` rebuilds the error and leaves what it knows in the extras.
    const values = event.exception?.values ?? [];
    if (values.some(({ type }) => type === 'ApiError')) {
        const known = isRecord(event.extra?.apiDetails) ? event.extra.apiDetails : {};
        return {
            status: typeof known.status === 'number' ? known.status : 0,
            method: asText(known.method),
            url: asText(known.url)
        };
    }
    if (values.some(({ value }) => NETWORK_FAILURE.test(value ?? ''))) {
        return { status: 0, ...lastUnansweredRequest(event) };
    }
    return null;
}

/**
 * The fixed text of a failed request: `API 500 GET /api/v1/admin/users/:x`, or `Red GET /...`
 * with no answer.
 *
 * @param failure - What is known of the request.
 * @returns A text with no value of the address and nothing the server wrote.
 */
export const describeFailure = ({ status, method, url }: RequestFailure): string =>
    [
        status > 0 ? `API ${status}` : 'Red',
        method && /^[A-Za-z]{3,7}$/.test(method) ? method.toUpperCase() : undefined,
        url ? toRouteTemplate(url) : undefined
    ]
        .filter(Boolean)
        .join(' ');

/** A frame of a script keeps its file; one of the page itself would carry its address. */
const sanitizeFrameFile = (file: string | undefined): string | undefined => {
    if (!file?.includes('/')) return file;
    const withoutQuery = file.replace(/[?#].*$/s, '');
    return /\.[cm]?[jt]sx?$/.test(withoutQuery) ? withoutQuery : toRouteTemplate(file);
};

/** Cleans the message and the frames of every exception of the event. */
function sanitizeExceptions(
    event: ErrorEvent,
    failureText: string | undefined
): ErrorEvent['exception'] {
    if (!event.exception?.values) return event.exception;
    return {
        ...event.exception,
        values: event.exception.values.map((exception) => ({
            ...exception,
            value: failureText ?? (exception.value ? maskText(exception.value) : exception.value),
            ...(exception.stacktrace?.frames
                ? {
                      stacktrace: {
                          ...exception.stacktrace,
                          frames: exception.stacktrace.frames.map((frame) => ({
                              ...frame,
                              filename: sanitizeFrameFile(frame.filename),
                              abs_path: sanitizeFrameFile(frame.abs_path)
                          }))
                      }
                  }
                : {})
        }))
    };
}

/**
 * Cleans what the SDK collected of the page request.
 *
 * @param request - The request of an event.
 * @returns The request with routes, and without body, cookies or query.
 */
export function sanitizeRequest(request: ErrorEvent['request']): ErrorEvent['request'] {
    if (!request) return request;
    const { data: _data, cookies: _cookies, query_string: _query, ...rest } = request;
    return {
        ...rest,
        ...(rest.url === undefined ? {} : { url: toRouteTemplate(rest.url) }),
        ...(rest.headers
            ? {
                  headers: Object.fromEntries(
                      Object.entries(rest.headers).map(([name, value]) => [
                          name,
                          /^referr?er$/i.test(name) ? toRouteTemplate(value) : value
                      ])
                  )
              }
            : {})
    };
}

/** Cleans the contexts; the ones about the browser hold nothing of a person. */
function sanitizeContexts(
    contexts: ErrorEvent['contexts'],
    fromApi: boolean
): ErrorEvent['contexts'] {
    if (!contexts) return contexts;
    const clean: NonNullable<ErrorEvent['contexts']> = {};
    for (const [name, context] of Object.entries(contexts)) {
        if (!context || TECHNICAL_CONTEXTS.has(name)) {
            clean[name] = context;
        } else if (name !== 'trace') {
            clean[name] = sanitizeRecord(context, fromApi);
        }
    }
    if (contexts.trace) {
        const { data: _data, ...trace } = contexts.trace;
        clean.trace = trace;
    }
    return clean;
}

/** What is sent when the event could not be cleaned: its type and its request. */
function minimalEvent(event: ErrorEvent): ErrorEvent {
    const requestId = event.tags?.requestId ?? event.tags?.request_id;
    return {
        type: undefined,
        event_id: event.event_id,
        timestamp: event.timestamp,
        level: event.level,
        platform: event.platform,
        environment: event.environment,
        release: event.release,
        exception: {
            values: [{ type: event.exception?.values?.[0]?.type ?? 'Error' }]
        },
        ...(typeof requestId === 'string' && /^[\w-]{1,64}$/.test(requestId)
            ? { tags: { requestId } }
            : {})
    };
}

/** The cleaning itself. May throw on an event with an unexpected shape. */
function cleanEvent(event: ErrorEvent, hint?: EventHint): ErrorEvent {
    const failure = findRequestFailure(event, hint);
    const fromApi = failure !== null;
    const failureText = failure ? describeFailure(failure) : undefined;
    const cleanMessage = (text: string) => failureText ?? maskText(text);

    return {
        ...event,
        // Every report of a request is rebuilt in the same place, so the stack would group them all.
        ...(failureText ? { fingerprint: [failureText] } : {}),
        // The id is enough to find the account in the panel.
        ...(event.user ? { user: { id: event.user.id } } : {}),
        ...(event.message ? { message: cleanMessage(event.message) } : {}),
        ...(event.logentry
            ? { logentry: { message: cleanMessage(event.logentry.message ?? '') } }
            : {}),
        ...(event.transaction ? { transaction: toRouteTemplate(event.transaction) } : {}),
        ...(event.exception ? { exception: sanitizeExceptions(event, failureText) } : {}),
        ...(event.request ? { request: sanitizeRequest(event.request) } : {}),
        ...(event.tags ? { tags: sanitizeRecord(event.tags, fromApi) as ErrorEvent['tags'] } : {}),
        ...(event.extra ? { extra: sanitizeRecord(event.extra, fromApi) } : {}),
        ...(event.contexts ? { contexts: sanitizeContexts(event.contexts, fromApi) } : {}),
        ...(event.breadcrumbs
            ? {
                  breadcrumbs: event.breadcrumbs
                      .map(sanitizeBreadcrumb)
                      .filter((breadcrumb): breadcrumb is Breadcrumb => breadcrumb !== null)
              }
            : {})
    };
}

/**
 * Takes personal data out of an event, whatever error it is.
 *
 * An API or network error is described only by its status, method and route. Any
 * other error keeps its type, message and stack, which are needed to fix it, with
 * the emails, phone numbers and web addresses of the message hidden.
 *
 * @param input - `{ event, hint }` as `beforeSend` receives them.
 * @returns A clean copy. If the cleaning fails, a minimal event and never the
 *   original one.
 */
export function sanitizeEvent({
    event,
    hint
}: {
    readonly event: ErrorEvent;
    readonly hint?: EventHint;
}): ErrorEvent {
    try {
        return cleanEvent(event, hint);
    } catch {
        return minimalEvent(event);
    }
}

/** A span as `beforeSendSpan` receives it. The SDK does not export its type by name. */
type SentSpan = Parameters<NonNullable<BrowserOptions['beforeSendSpan']>>[0];

/** Span attributes the SDK builds from the address of the page or of a request. */
const ADDRESS_ATTRIBUTE = /(?:^|[._])(?:url|uri|href|path|target|referr?er|route|from|to)$|^url\./;

/** Attributes that hold a query, a fragment, or the account besides its id. */
const DROPPED_ATTRIBUTE =
    /(?:query|fragment)$|^(?:user|enduser|sentry\.user)\.(?:email|username|name|full_name|ip_address)$/;

/** `[title="Ana"]` in the selector of a clicked or painted element. */
const SELECTOR_ATTRIBUTE = /\[[\w-]+=(?:"[^"]*"|'[^']*'|[^\]]*)\]/g;

const maskSpanText = (text: string): string => maskText(text.replace(SELECTOR_ATTRIBUTE, ''));

/** `GET https://...` or `/clientes/usuarios/ana`: the method stays, the address becomes a route. */
const sanitizeSpanName = (name: string): string => {
    const [, method = '', target = ''] = /^([A-Z]{3,7}\s+)?(.*)$/s.exec(name.trim()) ?? [];
    return /^(?:[a-z][a-z0-9+.-]*:)?\/\/|^\//i.test(target)
        ? `${method}${toRouteTemplate(target)}`
        : maskSpanText(name);
};

/**
 * Cleans a span: its name and the attributes that hold an address (HOS-3918).
 *
 * @param span - The finished span. Not modified.
 * @returns A clean copy. If the cleaning fails, the span without name or attributes.
 */
export function sanitizeSpan(span: SentSpan): SentSpan {
    try {
        const attributes: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(span.attributes ?? {})) {
            if (DROPPED_ATTRIBUTE.test(key)) continue;
            if (typeof value !== 'string') attributes[key] = value;
            else if (key === 'url.scheme') attributes[key] = value;
            else if (/^sentry\.(?:segment\.name|transaction)$/.test(key))
                attributes[key] = sanitizeSpanName(value);
            else if (ADDRESS_ATTRIBUTE.test(key)) attributes[key] = toRouteTemplate(value);
            else attributes[key] = maskSpanText(value);
        }
        return {
            ...span,
            name: sanitizeSpanName(span.name),
            attributes: attributes as SentSpan['attributes']
        };
    } catch {
        return { ...span, name: HIDDEN_SEGMENT, attributes: {} };
    }
}
