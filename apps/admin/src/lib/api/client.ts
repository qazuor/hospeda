import { redactSearchParams } from '@repo/utils';
import { z } from 'zod';
import { adminLogger } from '../../utils/logger';
import { ApiError } from '../errors';
import {
    ApiContractError,
    type ApiContractErrorInput,
    toContractIssues
} from '../errors/api-contract-error';
import { adminFetch } from './admin-fetch';

export type FetchApiInput = {
    readonly path: string;
    readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    readonly headers?: Record<string, string>;
    readonly body?: unknown;
    readonly signal?: AbortSignal;
};

export type FetchApiOutput<T> = {
    readonly data: T;
    readonly status: number;
};

/** Input of {@link fetchApi} with the schema of the data. */
export type FetchApiSchemaInput<T> = FetchApiInput & {
    /**
     * Schema of `data`, without the `{ success, data }` envelope. Use the HTTP version of what
     * the route declares in `responseSchema`: a `z.date()` never matches JSON.
     */
    readonly schema: z.ZodType<T>;
    /**
     * Pattern of the route, such as `/api/v1/admin/things/:id`, to name it in the error. Write it
     * by hand and never put a value in it. Without it, the error hides what follows the resource.
     */
    readonly route?: string;
};

/** The `schema` of a route that answers without a body (204). */
export const noContent: z.ZodType<undefined> = z.undefined();

/**
 * The schema of a page of a list.
 *
 * @param item - Schema of one row, in its HTTP version
 */
export function paginatedSchema<T extends z.ZodType>(item: T) {
    return z.object({
        items: z.array(item),
        pagination: z.object({
            page: z.number().int(),
            pageSize: z.number().int(),
            total: z.number().int(),
            totalPages: z.number().int()
        })
    });
}

/** An answer that says it failed. It carries `error`, and `data` may be missing. */
const FailureSchema = z.object({ success: z.literal(false) });

/** What every successful answer of the API is wrapped in. */
const EnvelopeSchema = z.object({ success: z.literal(true), data: z.unknown() });

/** Takes the data out of a successful answer, or throws an {@link ApiContractError}. */
function readContract<T>({
    text,
    schema,
    ...request
}: Pick<ApiContractErrorInput, 'path' | 'route' | 'method' | 'status'> & {
    readonly text: string;
    readonly schema: z.ZodType<T>;
}): T {
    if (text.trim() === '') {
        if (Object.is(schema, noContent)) return schema.parse(undefined);
        throw new ApiContractError({ ...request, reason: 'EMPTY' });
    }
    let body: unknown;
    try {
        body = JSON.parse(text);
    } catch {
        // The parser quotes the body in its message, so its error is not kept as the cause.
        throw new ApiContractError({ ...request, reason: 'MALFORMED' });
    }
    if (FailureSchema.safeParse(body).success)
        throw new ApiContractError({ ...request, reason: 'UNSUCCESSFUL' });
    const envelope = EnvelopeSchema.safeParse(body);
    if (!envelope.success) {
        const issues = toContractIssues({ schema: EnvelopeSchema, issues: envelope.error.issues });
        throw new ApiContractError({ ...request, reason: 'INVALID', issues });
    }
    const result = schema.safeParse(envelope.data.data);
    if (result.success) return result.data;
    const issues = toContractIssues({ schema, issues: result.error.issues });
    throw new ApiContractError({ ...request, reason: 'INVALID', issues });
}

/**
 * Reads a Vite environment variable by name.
 *
 * Vite statically replaces `import.meta.env.*` at build time for known
 * variable names. For dynamic key access we fall back to the full
 * `import.meta.env` object, which Vite exposes at runtime.
 */
const getEnvVar = (key: string): string | undefined => {
    const value = (import.meta.env as Record<string, string | undefined>)[key];
    return value;
};

const getBaseUrl = (): string => {
    const url = getEnvVar('VITE_API_URL');
    if (!url) {
        throw new Error('[admin] VITE_API_URL is not configured. Set it in your .env.local file.');
    }
    return url.replace(/\/$/, '');
};

/**
 * Calls the API with the session of the panel.
 *
 * With `schema`, `data` comes out of the envelope and is checked: an answer with another shape
 * rejects with an `ApiContractError`, so the caller shows its error state. Without `schema`,
 * `data` is the whole body, typed as `T` and not checked.
 *
 * @throws ApiError when the API answers with an error status
 * @throws ApiContractError when `schema` is given and the answer does not match it
 */
export function fetchApi<T>(input: FetchApiSchemaInput<T>): Promise<FetchApiOutput<T>>;
export function fetchApi<T>(
    input: FetchApiInput & { readonly schema?: undefined; readonly route?: undefined }
): Promise<FetchApiOutput<T>>;
export async function fetchApi<T>({
    path,
    method = 'GET',
    headers,
    body,
    signal,
    schema,
    route
}: FetchApiInput & Partial<Pick<FetchApiSchemaInput<T>, 'schema' | 'route'>>): Promise<
    FetchApiOutput<T>
> {
    const base = getBaseUrl();
    const url =
        path.startsWith('http://') || path.startsWith('https://')
            ? path
            : `${base}${path.startsWith('/') ? path : `/${path}`}`;
    const isJson = body !== undefined;
    const debugActorId = getEnvVar('VITE_DEBUG_ACTOR_ID');

    // HOS-4222: what a person searched for never reaches a log or an error.
    const loggableUrl = redactSearchParams({ value: url });

    adminLogger.debug(`Making API call to: ${loggableUrl}`);

    // HOS-2766: adminFetch adds `credentials: 'include'` and the admin surface
    // header, so `/api/v1/protected/*` resolves the admin session, not the web one.
    const res = await adminFetch({
        url,
        init: {
            method,
            headers: {
                ...(isJson ? { 'Content-Type': 'application/json' } : {}),
                ...(debugActorId ? { 'x-actor-id': debugActorId, 'x-user-id': debugActorId } : {}),
                ...headers
            },
            body: isJson ? JSON.stringify(body) : undefined,
            signal
        }
    });
    const status = res.status;
    const text = await res.text();
    let parsed: unknown;
    try {
        parsed = text ? JSON.parse(text) : undefined;
    } catch {
        // not json
        parsed = undefined;
    }
    if (!res.ok) {
        // Try to extract error message from different possible structures
        const errorBody = parsed as
            | {
                  message?: string;
                  error?: { message?: string; name?: string; code?: string };
                  success?: boolean;
              }
            | undefined;

        let message = `Request failed (${status})`;
        let errorCode: string | undefined;

        if (errorBody?.error?.message) {
            // API error with nested error object (like Zod errors)
            message = errorBody.error.message;
            errorCode = errorBody.error.code;
        } else if (errorBody?.message) {
            // Direct message property
            message = errorBody.message;
        }

        throw new ApiError(message, {
            status,
            code: errorCode as import('../errors').ApiErrorCode | undefined,
            body: parsed,
            url: loggableUrl,
            method
        });
    }
    if (schema)
        return { data: readContract({ text, schema, path, route, method, status }), status };

    // Guard against empty/null response body on successful responses
    if (parsed === undefined || parsed === null) {
        adminLogger.warn(
            `[fetchApi] Empty response body from ${method} ${loggableUrl} (status ${status})`
        );
        return { data: {} as T, status };
    }

    return { data: parsed as T, status };
}
