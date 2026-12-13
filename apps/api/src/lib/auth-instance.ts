/**
 * @file auth-instance.ts
 * @description Picks the Better Auth instance that serves a surface (HOS-2766).
 *
 * Each app (web, admin) has its own Better Auth instance, cookie prefix and
 * secret. Callers that know which surface they serve ask here instead of
 * importing a fixed `getAuth()`.
 */

import type { AuthSurface } from '@repo/config';
import { type Auth, getAuth } from './auth';
import { type AdminAuthInstance, getAdminAuth } from './auth-admin';

/**
 * Input for {@link getAuthForSurface}. RO-RO.
 */
export interface GetAuthForSurfaceInput {
    /** The surface whose instance is wanted. */
    readonly surface: AuthSurface;
}

/** The instance of either surface. */
export type SurfaceAuth = Auth | AdminAuthInstance;

/**
 * Returns the Better Auth instance of a surface.
 *
 * @param input - {@link GetAuthForSurfaceInput}
 * @returns The web instance for `web`, the admin instance for `admin`.
 */
export function getAuthForSurface({ surface }: GetAuthForSurfaceInput): SurfaceAuth {
    if (surface === 'admin') {
        return getAdminAuth();
    }
    return getAuth();
}
