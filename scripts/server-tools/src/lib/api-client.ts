/**
 * Thin client for the Hospeda admin API. Used by `cron-list` and
 * `cron-trigger`.
 *
 * Auth (HOS-4504): the cron endpoints accept a service token, sent as
 * `Authorization: Bearer`. It must equal `HOSPEDA_OPS_API_TOKEN` of the
 * target's API and does not expire.
 *
 * An admin session cookie is still supported as a fallback: when both are
 * configured, the token goes first and a GET answered 401 is retried with the
 * cookie. A POST is NEVER retried, because it may have run a job; it uses the
 * cookie only when an earlier GET already saw the token rejected
 * (`cron-trigger` always lists the jobs before triggering one).
 *
 * Response shape (mirrors `apps/api/src/schemas/response-schemas.ts`):
 *   success: { success: true, data: T, metadata?: {...} }
 *   error:   { success: false, error: { code, message, details?, reason? } }
 */

import { get } from './env.ts';
import { log } from './log.ts';
import type { Target } from './target.ts';

/** Standard success envelope returned by the Hospeda API. */
export interface ApiSuccess<T> {
    readonly success: true;
    readonly data: T;
    readonly metadata?: Readonly<Record<string, unknown>>;
}

/** Standard error envelope returned by the Hospeda API. */
export interface ApiError {
    readonly success: false;
    readonly error: {
        readonly code: string;
        readonly message: string;
        readonly details?: unknown;
        readonly reason?: string;
    };
    readonly metadata?: Readonly<Record<string, unknown>>;
}

/**
 * Thrown when the API returns non-2xx OR the success envelope says
 * `success: false`. Carries the status + parsed body so callers can
 * surface the API's own error message.
 */
export class HospedaApiError extends Error {
    readonly status: number;
    readonly body: unknown;

    constructor(message: string, status: number, body: unknown) {
        super(message);
        this.name = 'HospedaApiError';
        this.status = status;
        this.body = body;
    }
}

/** Public URL of the production API, used when HOSPEDA_API_URL is unset. */
export const PROD_API_DEFAULT_URL = 'https://api.hospeda.com.ar';

/** `.env.local` keys holding the credentials of each target. */
const CREDENTIAL_KEYS = {
    prod: { token: 'HOPS_OPS_TOKEN', cookie: 'HOPS_ADMIN_COOKIE' },
    staging: { token: 'HOPS_STAGING_OPS_TOKEN', cookie: 'HOPS_STAGING_ADMIN_COOKIE' }
} as const satisfies Record<Target, { readonly token: string; readonly cookie: string }>;

/** Tokens the API answered 401 to during this process; later requests skip them. */
const rejectedTokens = new Set<string>();

/**
 * Where the admin API of one target lives and the credentials that
 * authenticate against it. At least one of `token` / `cookie` is set.
 */
export interface ApiEndpoint {
    readonly target: Target;
    /** Base URL, no trailing slash. */
    readonly baseUrl: string;
    /** Ops service token of that target, when configured. */
    readonly token?: string;
    /** Full `Cookie` header value for an admin session on that target, when configured. */
    readonly cookie?: string;
}

/**
 * Read the credentials of a target. Only that target's keys are read, so a
 * staging run can never carry a prod credential, nor the reverse.
 *
 * @throws when neither the token nor the cookie is configured, or when one could
 * not travel in a header. `fetch` would print the whole value in its own error.
 */
function resolveCredentials(target: Target): Pick<ApiEndpoint, 'token' | 'cookie'> {
    const keys = CREDENTIAL_KEYS[target];
    const token = get(keys.token);
    const cookie = get(keys.cookie);
    if (!token && !cookie) {
        throw new Error(
            `${keys.token} is not set in scripts/server-tools/.env.local. Set it to the HOSPEDA_OPS_API_TOKEN of the ${target} API ` +
                `(${keys.cookie} still works as a fallback). Credentials of another target are never used.`
        );
    }
    if (token && /\s/.test(token)) {
        throw new Error(`${keys.token} contains whitespace. Paste the token on a single line.`);
    }
    if (cookie && /[\r\n]/.test(cookie)) {
        throw new Error(`${keys.cookie} contains a line break. Paste the cookie on a single line.`);
    }
    return { ...(token ? { token } : {}), ...(cookie ? { cookie } : {}) };
}

function stripSlash(url: string): string {
    return url.replace(/\/$/, '');
}

/**
 * Normalised hostname of a URL for identity comparison: lower-case, port
 * ignored, trailing root dot(s) stripped (`api.hospeda.com.ar.` is the same
 * host as `api.hospeda.com.ar`).
 *
 * @throws when the value is not an absolute URL.
 */
export function normalizedHostname(url: string): string {
    let hostname: string;
    try {
        hostname = new URL(url).hostname;
    } catch {
        throw new Error(`'${url}' is not a valid absolute URL.`);
    }
    return hostname.toLowerCase().replace(/\.+$/, '');
}

/**
 * Resolve the admin API endpoint of a target (HOS-1950).
 *
 *   prod    — `HOSPEDA_API_URL`, defaulting to {@link PROD_API_DEFAULT_URL};
 *             credentials from `HOPS_OPS_TOKEN` / `HOPS_ADMIN_COOKIE`.
 *   staging — `HOPS_STAGING_API_URL`, REQUIRED with no default, plus
 *             `HOPS_STAGING_OPS_TOKEN` / `HOPS_STAGING_ADMIN_COOKIE`. There is no single trustworthy
 *             source for the staging API host in the repo (the smoke script
 *             and the deployment docs disagree), and a staging command that
 *             silently fell back to the prod URL — or carried a prod
 *             credential to another host — is exactly the failure this guards.
 *
 * Staging NEVER falls back to `HOSPEDA_API_URL` or to the prod credentials,
 * and its URL may not point at the same host as prod.
 *
 * @throws when a required variable is missing, or when the staging URL
 * resolves to the prod host.
 */
export function resolveApiEndpoint(params: { readonly target: Target }): ApiEndpoint {
    const { target } = params;
    const prodUrl = stripSlash(get('HOSPEDA_API_URL') ?? PROD_API_DEFAULT_URL);
    if (target === 'prod') {
        return { target, baseUrl: prodUrl, ...resolveCredentials(target) };
    }

    const stagingUrlRaw = get('HOPS_STAGING_API_URL');
    if (!stagingUrlRaw) {
        throw new Error(
            "HOPS_STAGING_API_URL is not set in scripts/server-tools/.env.local — refusing to run against target 'staging' " +
                'without an explicit staging API URL (it never falls back to HOSPEDA_API_URL or to production). ' +
                'Set it to the public URL of hospeda-api-staging.'
        );
    }
    const stagingUrl = stripSlash(stagingUrlRaw);
    // Compare against BOTH the configured prod URL and the public prod
    // default: HOSPEDA_API_URL may point elsewhere (a tunnel, an internal
    // name) while the staging value still names the public prod host.
    const stagingHost = normalizedHostname(stagingUrl);
    const prodHosts = new Set([
        normalizedHostname(prodUrl),
        normalizedHostname(PROD_API_DEFAULT_URL)
    ]);
    if (prodHosts.has(stagingHost)) {
        throw new Error(
            `HOPS_STAGING_API_URL (${stagingUrl}) points at the same host as the prod API (${[...prodHosts].join(' / ')}) — refusing to run a staging command against production.`
        );
    }
    return { target, baseUrl: stagingUrl, ...resolveCredentials(target) };
}

/**
 * Build a client pointed at the admin API of the given target. Throws
 * with an actionable message when that target's URL or credential is not
 * configured (see {@link resolveApiEndpoint}).
 */
export function createHospedaApiClient(params: { readonly target: Target }): HospedaApiClient {
    return new HospedaApiClient(resolveApiEndpoint(params));
}

class HospedaApiClient {
    private readonly endpoint: ApiEndpoint;

    constructor(endpoint: ApiEndpoint) {
        this.endpoint = endpoint;
    }

    /** Base URL the client is talking to (host + scheme, no trailing slash). */
    baseUrl(): string {
        return this.endpoint.baseUrl;
    }

    /** Issue an authenticated GET and return the unwrapped `data` field. */
    async get<T>(path: string, query: Record<string, string> = {}): Promise<T> {
        return this.request<T>('GET', path, { query });
    }

    /** Issue an authenticated POST and return the unwrapped `data` field. */
    async post<T>(path: string, body?: unknown, query: Record<string, string> = {}): Promise<T> {
        return this.request<T>('POST', path, { body, query });
    }

    /** One HTTP attempt with exactly one credential header. */
    private send(
        method: 'GET' | 'POST',
        url: URL,
        body: unknown,
        credential: Readonly<Record<string, string>>
    ): Promise<Response> {
        return fetch(url, {
            method,
            headers: {
                ...credential,
                Accept: 'application/json',
                ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            // Better Auth uses SameSite=Lax; an explicit Origin header
            // mirrors what a browser would send so origin-check
            // middleware does not bounce us.
            redirect: 'manual'
        });
    }

    private async request<T>(
        method: 'GET' | 'POST',
        path: string,
        init: { body?: unknown; query?: Record<string, string> }
    ): Promise<T> {
        const url = new URL(`${this.endpoint.baseUrl}${path}`);
        for (const [k, v] of Object.entries(init.query ?? {})) {
            url.searchParams.set(k, v);
        }

        const { target, token, cookie } = this.endpoint;
        const keys = CREDENTIAL_KEYS[target];
        const send = (credential: Readonly<Record<string, string>>): Promise<Response> =>
            this.send(method, url, init.body, credential);

        const useToken = token !== undefined && !(cookie && rejectedTokens.has(token));
        let response = await send(
            useToken ? { Authorization: `Bearer ${token}` } : { Cookie: cookie ?? '' }
        );
        if (response.status === 401 && useToken) {
            rejectedTokens.add(token);
            if (method === 'GET' && cookie) {
                log.warn(`The API rejected ${keys.token}; retrying with ${keys.cookie}.`);
                response = await send({ Cookie: cookie });
            }
        }

        const text = await response.text();
        const parsed = text ? safeJsonParse(text) : undefined;

        if (!response.ok) {
            const message = formatErrorMessage(parsed, response.status, response.statusText);
            // Make a rejected credential actionable: name the key to fix.
            if (response.status === 401) {
                const tried = [token ? keys.token : null, cookie ? keys.cookie : null]
                    .filter((key) => key !== null)
                    .join(' and ');
                throw new HospedaApiError(
                    `${message}\n\nThe ${target} API rejected ${tried}. Check that ${keys.token} in scripts/server-tools/.env.local equals HOSPEDA_OPS_API_TOKEN on the ${target} API, and that the API was redeployed after setting it.`,
                    401,
                    parsed ?? text
                );
            }
            throw new HospedaApiError(message, response.status, parsed ?? text);
        }

        // The standard envelope is { success: true, data: T }. Surface
        // the inner `data` so callers don't have to unwrap manually.
        if (isApiSuccess<T>(parsed)) {
            return parsed.data;
        }
        if (isApiError(parsed)) {
            throw new HospedaApiError(
                `API ${method} ${path} replied success:false — ${parsed.error.message}`,
                response.status,
                parsed
            );
        }
        // Some 204-style responses have no body — return undefined cast
        // as T. Callers expecting data should not call those endpoints.
        return parsed as T;
    }
}

export type { HospedaApiClient };

function isApiSuccess<T>(value: unknown): value is ApiSuccess<T> {
    return (
        typeof value === 'object' &&
        value !== null &&
        (value as { success?: unknown }).success === true &&
        'data' in (value as object)
    );
}

function isApiError(value: unknown): value is ApiError {
    return (
        typeof value === 'object' &&
        value !== null &&
        (value as { success?: unknown }).success === false &&
        'error' in (value as object)
    );
}

function safeJsonParse(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

function formatErrorMessage(body: unknown, status: number, statusText: string): string {
    if (isApiError(body)) {
        return `Hospeda API ${status} ${body.error.code}: ${body.error.message}`;
    }
    return `Hospeda API ${status} ${statusText}`;
}
