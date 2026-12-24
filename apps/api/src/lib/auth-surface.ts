/**
 * @file auth-surface.ts
 * @description Decides which surface's session the API reads for a request
 * (HOS-2766 §6.6).
 *
 * Precedence:
 * 1. `path` starts with `/api/v1/admin/` → `admin` (the header is ignored,
 *    even when it says `web`): a web session never reaches an admin route.
 * 2. The `x-hospeda-surface` header, trimmed and lowercased, is exactly
 *    `admin` → `admin`. The admin app sends it on every call outside the
 *    admin route tree (`/api/v1/public/auth/me`, protected routes, ...).
 * 3. Anything else (no header, an unknown value) → `web`.
 *
 * Forging the header only picks which of the browser's OWN cookies is read;
 * a foreign site cannot read them. The header is NOT a cross-site boundary:
 * the admin cookie lives on the apex domain and the global CORS policy trusts
 * the web origin with credentials, so a page on the web origin passes the
 * preflight and the browser attaches the admin cookie. That gap is closed
 * elsewhere (HOS-2766 I-2, `admin-origin-guard.ts`): when the resolved surface
 * is `admin` and the request carries an `Origin`, it must be the admin origin,
 * or `authMiddleware` serves a guest. It relies on browsers sending `Origin`
 * on cross-origin requests; a request with no `Origin` is not refused.
 *
 * Better Auth's own endpoints are decided by their mount path, before the header:
 * `/api/auth/*` is served by the web instance and `/api/admin-auth/*` by the admin one,
 * so the guards must look at that same session. Honouring the header there let a caller
 * show the guards one session and act on the other (HOS-354).
 */

import { ADMIN_AUTH_BASE_PATH, type AuthSurface, WEB_AUTH_BASE_PATH } from '@repo/config';

/** Path prefix of the admin route tree. */
const ADMIN_ROUTE_PREFIX = '/api/v1/admin/';

/**
 * Input for {@link resolveAuthSurface}. RO-RO.
 */
export interface ResolveAuthSurfaceInput {
    /** The request path (no origin, no query). */
    readonly path: string;
    /** Raw value of the `x-hospeda-surface` header, if any. */
    readonly surfaceHeader: string | null | undefined;
}

/**
 * Resolves the surface whose Better Auth session a request uses.
 *
 * @param input - {@link ResolveAuthSurfaceInput}
 * @returns `admin` or `web`, per the precedence in the file header.
 */
export function resolveAuthSurface({ path, surfaceHeader }: ResolveAuthSurfaceInput): AuthSurface {
    if (path.startsWith(ADMIN_ROUTE_PREFIX) || path.startsWith(`${ADMIN_AUTH_BASE_PATH}/`)) {
        return 'admin';
    }
    if (path.startsWith(`${WEB_AUTH_BASE_PATH}/`)) {
        return 'web';
    }
    if (surfaceHeader?.trim().toLowerCase() === 'admin') {
        return 'admin';
    }
    return 'web';
}
