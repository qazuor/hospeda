/**
 * The single `fetch` entry point of the admin app (HOS-2766).
 *
 * The web and the admin keep independent Better Auth sessions on the same API.
 * The API picks the admin session for `/api/v1/admin/*` by route, but the admin
 * also calls `/api/v1/protected/*` and `/api/v1/public/auth/me`, where the route
 * alone cannot tell the two apps apart. So every admin request carries the
 * `x-hospeda-surface: admin` header ({@link AUTH_SURFACE_HEADER}) plus
 * `credentials: 'include'` for the admin cookie.
 *
 * Every API call in `apps/admin/src` goes through here; the guard
 * `test/guards/admin-fetch-surface-header.guard.test.ts` fails on a bare
 * `fetch(` anywhere else. The Better Auth client does not need the header: its
 * base path is already the admin instance's.
 *
 * @module lib/api/admin-fetch
 */

import { AUTH_SURFACE_HEADER } from '@repo/config';
import { invalidateAuthSession, withAuthSessionChange } from '../auth-session-cache';

/** The surface every admin request declares. */
const ADMIN_SURFACE = 'admin';

/**
 * Input for {@link adminFetch}. RO-RO.
 */
export interface AdminFetchInput {
    /** Absolute (or same-origin relative) URL to request. */
    readonly url: string;
    /** Standard `fetch` init. `credentials` is always forced to `include`. */
    readonly init?: RequestInit;
}

/**
 * Returns the caller's headers with the admin surface header set.
 *
 * A plain-object input stays a plain object (keys keep their spelling) and any
 * case variant of the surface header is dropped first, so the header can never
 * be sent twice or downgraded to `web`.
 *
 * @param params - RO: `{ headers }` as received in `RequestInit`.
 * @returns Headers ready to hand to `fetch`.
 */
const withSurfaceHeader = ({
    headers
}: {
    readonly headers: HeadersInit | undefined;
}): HeadersInit => {
    if (headers === undefined || (!(headers instanceof Headers) && !Array.isArray(headers))) {
        const record: Record<string, string> = {};
        for (const [key, value] of Object.entries(headers ?? {})) {
            if (key.toLowerCase() !== AUTH_SURFACE_HEADER) {
                record[key] = value;
            }
        }
        record[AUTH_SURFACE_HEADER] = ADMIN_SURFACE;
        return record;
    }
    const merged = new Headers(headers);
    merged.set(AUTH_SURFACE_HEADER, ADMIN_SURFACE);
    return merged;
};

/**
 * Performs a `fetch` as the admin app: admin cookie included and the admin
 * surface header set. Returns the raw `Response`, so callers keep full control
 * (JSON parsing, error mapping, SSE streaming through `response.body`).
 *
 * @param input - {@link AdminFetchInput}
 * @returns The `Response` of the underlying `fetch`.
 *
 * @example
 * ```ts
 * const res = await adminFetch({
 *     url: `${apiUrl}/api/v1/protected/auth/change-password`,
 *     init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }
 * });
 * ```
 */
export const adminFetch = async ({ url, init }: AdminFetchInput): Promise<Response> => {
    const send = () =>
        fetch(url, {
            ...init,
            headers: withSurfaceHeader({ headers: init?.headers }),
            credentials: 'include'
        });
    const pathname = url.split(/[?#]/, 1)[0];
    const changesSession =
        init?.method?.toUpperCase() === 'POST' &&
        (pathname?.endsWith('/api/v1/protected/auth/change-password') ||
            pathname?.endsWith('/api/v1/admin/auth/sessions/revoke-others'));
    const response = await (changesSession ? withAuthSessionChange({ change: send }) : send());
    if (response.status === 401) invalidateAuthSession();
    return response;
};
