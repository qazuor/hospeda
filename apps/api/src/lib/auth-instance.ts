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

/**
 * Input for {@link getAuthForSurface}. RO-RO.
 */
export interface GetAuthForSurfaceInput {
    /** The surface whose instance is wanted. */
    readonly surface: AuthSurface;
}

/**
 * Returns the Better Auth instance of a surface.
 *
 * Only the web instance exists today; the admin branch arrives with the admin
 * instance (HOS-2766 PR 2), and the return type becomes a union then.
 *
 * @param input - {@link GetAuthForSurfaceInput}
 * @returns The instance serving the surface.
 * @throws Error if the surface has no instance yet.
 */
export function getAuthForSurface({ surface }: GetAuthForSurfaceInput): Auth {
    if (surface === 'web') {
        return getAuth();
    }
    throw new Error(`No Better Auth instance exists yet for the "${surface}" surface`);
}
