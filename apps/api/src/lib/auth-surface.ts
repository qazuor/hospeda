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
 * a foreign site cannot read them, and the non-simple header forces a CORS
 * preflight only trusted origins pass.
 *
 * Better Auth's own endpoints do not go through this rule: `/api/auth/*` is
 * served by the web instance and `/api/admin-auth/*` by the admin one.
 */

import type { AuthSurface } from '@repo/config';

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
    if (path.startsWith(ADMIN_ROUTE_PREFIX)) {
        return 'admin';
    }
    if (surfaceHeader?.trim().toLowerCase() === 'admin') {
        return 'admin';
    }
    return 'web';
}
