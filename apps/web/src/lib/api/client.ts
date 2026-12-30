/**
 * Centralized API client for consuming apps/api public endpoints.
 * Provides typed fetch wrapper with error handling, timeout, and query serialization.
 */
import { locales as SUPPORTED_LOCALES } from '@repo/i18n/web';
import { getApiUrl, getInternalApiUrl, getInternalRequestSecret } from '../env';
import { notifyPendingItemsStale } from '../pending-items-cache';
import { getOrSetCached } from './ssr-cache';
import type {
    ApiError,
    ApiErrorResponse,
    ApiResult,
    ApiSuccessResponse,
    PaginatedResponse
} from './types';

/**
 * Request header carrying the locale segment of the page the browser is
 * currently on (HOS-605). The API's return-URL resolver
 * (`resolveReturnUrlLocale`) reads this as the highest-precedence signal —
 * "an explicit locale in the URL" — so a purchase started from `/es/...`
 * returns to `/es/...` regardless of the account's saved language
 * preference. Only set for BROWSER requests: an SSR-to-API call has no
 * `window`, and Referer alone is not reliable cross-origin (the site's
 * `Referrer-Policy: strict-origin-when-cross-origin` strips the path).
 */
const CLIENT_LOCALE_HEADER = 'X-Client-Locale';

/**
 * Reads the current page's locale segment from `window.location.pathname`
 * (e.g. `/es/mi-cuenta/addons/` -> `'es'`). Returns `null` outside the
 * browser, when `location`/`pathname` is unavailable, or when the path has
 * no valid locale segment.
 *
 * Two defensive choices here, each pinned to a real failure found writing
 * this function, not a hypothetical:
 *
 * 1. Validates against `@repo/i18n/web`'s `locales`, NOT
 *    `apps/web/src/lib/i18n.ts`'s `isValidLocale`. This module (`client.ts`)
 *    is imported by nearly every component test in the app, and 130+ of
 *    those test files blindly `vi.mock('.../lib/i18n', () => ({
 *    createTranslations }))` to avoid loading real locale JSON under jsdom —
 *    a mock that provides no `isValidLocale`. `@repo/i18n`/`@repo/i18n/web`
 *    has zero mocks anywhere in this app's test suite.
 * 2. Reads `window.location?.pathname` with optional chaining, not a bare
 *    property access. 26+ test files stub `window.location` via
 *    `Object.defineProperty(window, 'location', { value: { href: '' } } )`
 *    (jsdom rejects a direct `location.href` assignment) — a stub with NO
 *    `pathname` at all. A bare `.pathname.split(...)` threw
 *    `TypeError: Cannot read properties of undefined (reading 'split')`
 *    inside every one of those tests' `beforeEach`, caught by this
 *    function's caller's try/catch and silently turned into `{ ok: false }`
 *    — the fetch mock never fired, with no thrown error surfacing anywhere
 *    (confirmed via a temporary console.error in that catch block; removed
 *    once diagnosed). This is the actual root cause PlanPurchaseButton's
 *    suite hit; (1) above was a real but secondary risk fixed pre-emptively.
 */
export function readClientLocaleFromPath(): string | null {
    if (typeof window === 'undefined') return null;
    const segment = window.location?.pathname?.split('/')[1];
    return segment && (SUPPORTED_LOCALES as readonly string[]).includes(segment) ? segment : null;
}

/** Resolved lazily on first request so module import never throws. */
let _cachedBaseUrl: string | undefined;

/**
 * Resolves the API base URL. During SSR, prefers the internal API URL
 * (HOS-103) so server-to-server fetches stay on the internal network; the
 * browser bundle and any SSR call without an internal URL configured fall back
 * to the public URL.
 */
function resolveBaseUrl(): string {
    if (import.meta.env.SSR) {
        const internal = getInternalApiUrl();
        if (internal) {
            return internal;
        }
    }
    return getApiUrl().replace(/\/$/, '');
}

function getBaseUrl(): string {
    if (!_cachedBaseUrl) {
        _cachedBaseUrl = resolveBaseUrl();
    }
    return _cachedBaseUrl;
}

const REQUEST_TIMEOUT = 10_000;

/**
 * Headers carrying the visiting client's IP for the current SSR request
 * (HOS-1973). Empty in the browser and outside a request scope. Read through
 * a `globalThis` accessor so this browser-safe module never imports
 * `node:async_hooks` (see `visitor-ip-context.ts`).
 */
function getVisitorHeaders(): Record<string, string> {
    if (!import.meta.env.SSR) return {};
    const accessor = (globalThis as Record<symbol, unknown>)[
        Symbol.for('hospeda.web.visitorForwardHeaders')
    ];
    return typeof accessor === 'function' ? (accessor as () => Record<string, string>)() : {};
}

/**
 * Serialize query parameters into a URL search string.
 */
function serializeParams(params?: Record<string, unknown>): string {
    if (!params) return '';
    const searchParams = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null && value !== '') {
            searchParams.set(key, String(value));
        }
    }
    const str = searchParams.toString();
    return str ? `?${str}` : '';
}

/**
 * Parse an error response or network error into a structured ApiError.
 */
function parseError({ status, body }: { status: number; body?: unknown }): ApiError {
    if (body && typeof body === 'object' && 'error' in body) {
        const errBody = body as ApiErrorResponse;
        return {
            status,
            message: errBody.error.message,
            code: errBody.error.code,
            reason: errBody.error.reason,
            details: errBody.error.details,
            missing: errBody.error.missing
        };
    }
    return {
        status,
        message: `API request failed with status ${status}`
    };
}

/** True for a `/api/v1/protected/*` path (the tier the pending items depend on). */
function isProtectedPath({ path }: { readonly path: string }): boolean {
    return path.startsWith('/api/v1/protected/');
}

/**
 * Execute a fetch request with timeout and error handling.
 */
async function request<T>({
    method,
    path,
    params,
    body,
    withCredentials,
    cookieHeader,
    headers: extraHeaders,
    cacheTtlMs,
    timeoutMs,
    keepalive
}: {
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    params?: Record<string, unknown>;
    body?: unknown;
    withCredentials?: boolean;
    /**
     * Raw `Cookie` header to forward on the outgoing request. Required for SSR
     * callers because `credentials: 'include'` only forwards cookies in browser
     * context — server-to-server fetch has no cookie jar to draw from.
     */
    cookieHeader?: string;
    /**
     * Additional request headers to merge in alongside the defaults (Accept,
     * Content-Type, cookie). Used by callers that hit endpoints requiring
     * extra headers.
     */
    headers?: Record<string, string>;
    /**
     * When set (> 0), enables the short-TTL SSR cache for this request (HOS-103).
     * Only honoured for anonymous GETs during SSR (see the `cacheable` guard
     * below). Used by public "catalog" endpoints (destinations, stats,
     * announcements, featured accommodations, latest posts, testimonials) whose
     * SSR fan-out otherwise exhausts the public rate-limit bucket.
     */
    cacheTtlMs?: number;
    /**
     * Optional override for the request's abort timeout, in milliseconds.
     * Defaults to {@link REQUEST_TIMEOUT} (10s) when omitted. Use this for
     * endpoints whose backend work legitimately exceeds the default budget
     * (e.g. the AI translate endpoint, which performs up to ~8 sequential
     * LLM calls) — BETA-135.
     */
    timeoutMs?: number;
    /**
     * Let the request outlive the page (`fetch` keepalive). For fire-and-forget
     * telemetry sent from a link the visitor is about to follow (HOS-920).
     */
    keepalive?: boolean;
}): Promise<ApiResult<T>> {
    // SPEC-131: never let this function throw — a misconfigured env or network
    // error must resolve to { ok: false } so callers keep the ApiResult<T>
    // contract. The fetch + parse lives in `exec`; the URL is computed inside it
    // so a bad base URL surfaces as an error result, not a thrown exception.
    const effectiveTimeoutMs = timeoutMs ?? REQUEST_TIMEOUT;
    const exec = async (confirmHeaders?: Record<string, string>): Promise<ApiResult<T>> => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), effectiveTimeoutMs);
        try {
            const url = `${getBaseUrl()}${path}${serializeParams(params)}`;
            const headers: Record<string, string> = {
                Accept: 'application/json',
                ...getVisitorHeaders(),
                ...extraHeaders,
                ...confirmHeaders
            };
            if (body) {
                headers['Content-Type'] = 'application/json';
            }
            if (cookieHeader) {
                headers.cookie = cookieHeader;
            }
            // HOS-605: tell the API which locale the browser is ACTUALLY on,
            // so a mutation that triggers a return-URL build (checkout,
            // addon purchase, subscription start) can honor it over the
            // account's saved preference. Browser-only; never set during SSR.
            const clientLocale = readClientLocaleFromPath();
            if (clientLocale) {
                headers[CLIENT_LOCALE_HEADER] = clientLocale;
            }
            // HOS-103: over the internal URL during SSR, attach the shared secret
            // so the API exempts this server-to-server traffic from the public
            // per-IP rate limit. Gated on SSR + a configured internal URL so the
            // secret never reaches the browser bundle nor travels over the public
            // network. Fails safe: no secret configured → no header → no bypass.
            if (import.meta.env.SSR && getInternalApiUrl()) {
                const internalSecret = getInternalRequestSecret();
                if (internalSecret) {
                    headers['X-Internal-Request'] = internalSecret;
                }
            }

            const response = await fetch(url, {
                method,
                headers,
                body: body ? JSON.stringify(body) : undefined,
                signal: controller.signal,
                ...(keepalive ? { keepalive: true } : {}),
                ...(withCredentials ? { credentials: 'include' as RequestCredentials } : {})
            });

            const responseBody: unknown = await response.json().catch(() => null);

            if (!response.ok) {
                return {
                    ok: false,
                    error: {
                        ...parseError({ status: response.status, body: responseBody }),
                        ...(response.headers?.get('retry-after')
                            ? { retryAfter: response.headers.get('retry-after') ?? undefined }
                            : {})
                    }
                };
            }

            // A successful mutation on a protected path can change what the
            // visitor has pending (a saved draft, a read conversation, an answered
            // review). One choke point here beats a call in every island.
            if (method !== 'GET' && isProtectedPath({ path })) {
                notifyPendingItemsStale();
            }

            // HOS-2009: `no-store` on a 2xx is the API's degraded-state signal
            // (public reads whose effective set failed to resolve). Surface it
            // so the calling page can refuse to cache its own HTML at the edge.
            const degraded = /\bno-store\b/i.test(response.headers?.get('cache-control') ?? '')
                ? ({ degraded: true } as const)
                : {};

            // API responses are wrapped in { success, data, metadata }
            const successBody = responseBody as ApiSuccessResponse<T>;
            if (successBody && typeof successBody === 'object' && 'data' in successBody) {
                return { ok: true, data: successBody.data, ...degraded };
            }

            // Fallback: return raw body as data
            return { ok: true, data: responseBody as T, ...degraded };
        } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
                return {
                    ok: false,
                    error: { status: 408, message: `Request timeout after ${effectiveTimeoutMs}ms` }
                };
            }
            return {
                ok: false,
                error: {
                    status: 0,
                    message: err instanceof Error ? err.message : 'Network error'
                }
            };
        } finally {
            clearTimeout(timeoutId);
        }
    };

    // Route anonymous GETs through the short-TTL SSR cache when the caller opts
    // in (HOS-103). Every other request (mutations, authenticated reads, and all
    // browser-side calls) executes directly.
    const cacheable =
        method === 'GET' &&
        !withCredentials &&
        !cookieHeader &&
        body === undefined &&
        typeof cacheTtlMs === 'number' &&
        cacheTtlMs > 0 &&
        import.meta.env.SSR;

    if (!cacheable) {
        const result = await exec();
        // HOS-354: inside a customer's account some operations are refused and others
        // need a confirmation. Handled here so no screen has to know about it.
        if (
            result.ok ||
            method === 'GET' ||
            typeof window === 'undefined' ||
            !(
                result.error.reason?.startsWith('ACT_AS_') ||
                result.error.reason === 'ACCOUNT_UNCLAIMED'
            )
        ) {
            return result;
        }
        const { ACT_AS_CONFIRM_HEADERS, resolveActAsRefusal } = await import(
            '../act-as/act-as-refusal'
        );
        const confirmed = await resolveActAsRefusal({ reason: result.error.reason, path });
        return confirmed ? exec(ACT_AS_CONFIRM_HEADERS) : result;
    }

    return getOrSetCached<ApiResult<T>>({
        key: `GET ${path}${serializeParams(params)}`,
        ttlMs: cacheTtlMs as number,
        loader: exec,
        // Only cache successful responses; errors are retried next call.
        isCacheable: (result) => result.ok === true
    });
}

/**
 * API client with typed HTTP methods.
 */
export const apiClient = {
    /**
     * GET request returning typed data.
     *
     * @param cacheTtlMs - Optional. When set (> 0), enables the short-TTL SSR
     *   cache for this call (HOS-103). Only public "catalog" endpoints should
     *   opt in; never pass it for interactive (search) or personalized reads.
     */
    get<T>({
        path,
        params,
        cacheTtlMs,
        headers,
        cookieHeader
    }: {
        path: string;
        params?: Record<string, unknown>;
        cacheTtlMs?: number;
        /**
         * Extra request headers to forward (HOS-1141). Added for the QR
         * resolution call, which is a server-to-server request whose whole
         * purpose is to tell the API about the ORIGINAL client — without
         * forwarding, every scan the API records describes the web server.
         */
        headers?: Record<string, string>;
        /**
         * Raw `Cookie` header to forward (HOS-1141).
         *
         * Distinct in intent from `getProtected`: this stays an
         * anonymous-capable public GET that merely lets the API RECOGNISE a
         * signed-in caller when there is one, not a call that fails without a
         * session. Note that passing it also disqualifies the request from the
         * SSR cache (see the `cacheable` guard in `request`), which is the
         * correct behaviour for a per-visitor response and is relied on by the
         * QR route.
         */
        cookieHeader?: string;
    }): Promise<ApiResult<T>> {
        return request<T>({ method: 'GET', path, params, cacheTtlMs, headers, cookieHeader });
    },

    /**
     * GET request returning paginated data.
     *
     * @param cacheTtlMs - Optional. When set (> 0), enables the short-TTL SSR
     *   cache for this call (HOS-103). Only public "catalog" endpoints should
     *   opt in; never pass it for interactive (search) or personalized reads.
     */
    getList<T>({
        path,
        params,
        cacheTtlMs
    }: {
        path: string;
        params?: Record<string, unknown>;
        cacheTtlMs?: number;
    }): Promise<ApiResult<PaginatedResponse<T>>> {
        return request<PaginatedResponse<T>>({ method: 'GET', path, params, cacheTtlMs });
    },

    /** POST request */
    post<T>({ path, body }: { path: string; body?: unknown }): Promise<ApiResult<T>> {
        return request<T>({ method: 'POST', path, body });
    },

    /** PATCH request */
    patch<T>({ path, body }: { path: string; body?: unknown }): Promise<ApiResult<T>> {
        return request<T>({ method: 'PATCH', path, body, withCredentials: true });
    },

    /** PUT request (full-replacement update, authenticated) */
    put<T>({ path, body }: { path: string; body?: unknown }): Promise<ApiResult<T>> {
        return request<T>({ method: 'PUT', path, body, withCredentials: true });
    },

    /** DELETE request */
    delete<T>({ path }: { path: string }): Promise<ApiResult<T>> {
        return request<T>({ method: 'DELETE', path, withCredentials: true });
    },

    /**
     * GET request with authentication credentials.
     * Pass `cookieHeader` from SSR callers (e.g. Astro pages) — browser callers
     * can rely on `credentials: 'include'` and should omit it.
     */
    getProtected<T>({
        path,
        params,
        cookieHeader
    }: {
        path: string;
        params?: Record<string, unknown>;
        cookieHeader?: string;
    }): Promise<ApiResult<T>> {
        return request<T>({
            method: 'GET',
            path,
            params,
            withCredentials: true,
            cookieHeader
        });
    },

    /**
     * GET request returning paginated data with authentication credentials.
     * Protected counterpart of `getList`: forwards the session cookie so
     * browser callers (`credentials: 'include'`) and SSR callers (`cookieHeader`)
     * can hit `/protected/*` list endpoints without a 401.
     */
    getListProtected<T>({
        path,
        params,
        cookieHeader
    }: {
        path: string;
        params?: Record<string, unknown>;
        cookieHeader?: string;
    }): Promise<ApiResult<PaginatedResponse<T>>> {
        return request<PaginatedResponse<T>>({
            method: 'GET',
            path,
            params,
            withCredentials: true,
            cookieHeader
        });
    },

    /**
     * POST request with authentication credentials.
     *
     * @param headers - Optional extra request headers. `X-Idempotency-Key` is no longer
     *   enforced by any endpoint (`idempotencyKeyMiddleware` was removed by HOS-1416) and is
     *   not allowed by the CORS preflight; do not send it from a browser.
     * @param timeoutMs - Optional override for the request's abort timeout, in
     *   milliseconds. Defaults to 10s. Use for endpoints whose backend work
     *   legitimately exceeds the default budget (e.g. the AI translate
     *   endpoint — BETA-135).
     */
    postProtected<T>({
        path,
        body,
        cookieHeader,
        headers,
        timeoutMs,
        keepalive
    }: {
        path: string;
        body?: unknown;
        cookieHeader?: string;
        headers?: Record<string, string>;
        timeoutMs?: number;
        /** Let the request outlive the page that sent it (telemetry from an outbound link). */
        keepalive?: boolean;
    }): Promise<ApiResult<T>> {
        return request<T>({
            method: 'POST',
            path,
            body,
            withCredentials: true,
            cookieHeader,
            headers,
            timeoutMs,
            keepalive
        });
    }
};

/** Maximum page size allowed by the API validation layer */
const MAX_PAGE_SIZE = 100;

/**
 * Fetch all items from a paginated list endpoint by iterating through pages.
 *
 * @param fetcher - Function that fetches a single page given params
 * @param params - Additional query parameters to pass through
 * @returns All items concatenated across all pages
 */
export async function fetchAllPages<T>({
    fetcher,
    params
}: {
    fetcher: (p: Record<string, unknown>) => Promise<ApiResult<PaginatedResponse<T>>>;
    params?: Record<string, unknown>;
}): Promise<readonly T[]> {
    const baseParams = { ...params, pageSize: MAX_PAGE_SIZE, page: 1 };
    const firstResult = await fetcher(baseParams);

    if (!firstResult.ok) {
        return [];
    }

    const { items, pagination } = firstResult.data;
    const allItems: T[] = [...items];

    if (pagination.totalPages > 1) {
        const pageNumbers = Array.from({ length: pagination.totalPages - 1 }, (_, i) => i + 2);
        const results = await Promise.all(
            pageNumbers.map((page) => fetcher({ ...baseParams, page }))
        );
        for (const result of results) {
            if (result.ok) {
                allItems.push(...result.data.items);
            }
        }
    }

    return allItems;
}
