/**
 * Better Auth React client for the admin application.
 *
 * Provides authentication methods (signIn, signOut) and session management
 * via React hooks.
 *
 * HOS-2766: the admin has its OWN Better Auth instance, mounted at
 * `ADMIN_AUTH_BASE_PATH` (`/api/admin-auth`), with its own cookie and secret,
 * so signing in or out here never touches the web session of the same browser.
 * No client plugin is registered: `adminClient()` targeted endpoints that the
 * admin instance answers with 403 and keeps out of its allowlist, and the
 * admin instance has no sign-up (email and password only, D-2).
 *
 * @module auth-client
 */

import { ADMIN_AUTH_BASE_PATH } from '@repo/config';
import { createAuthClient } from 'better-auth/react';
import { invalidateAuthSession, withAuthSessionChange } from './auth-session-cache';

/**
 * Resolves the API base URL for Better Auth client initialization.
 *
 * This function intentionally reads `import.meta.env` directly rather than
 * going through the centralized `env` module. The reason is that
 * `createAuthClient` is called at module-load time (top-level), which happens
 * before the env singleton is safe to initialize in all environments (e.g.
 * SSR, tests). Reading `import.meta.env` directly avoids triggering the
 * full Zod validation at module-load time.
 *
 * All other files should use `env` from `@/env` instead of reading
 * `import.meta.env` directly.
 */
function getBaseURL(): string {
    if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) {
        return import.meta.env.VITE_API_URL as string;
    }
    if (typeof process !== 'undefined' && process.env?.HOSPEDA_API_URL) {
        return process.env.HOSPEDA_API_URL;
    }
    throw new Error('VITE_API_URL or HOSPEDA_API_URL environment variable is required');
}

/**
 * Better Auth client instance configured for the Hospeda admin app.
 *
 * Talks to the admin Better Auth instance. Session is cookie-based
 * (credentials: 'include' is automatic). It needs no `x-hospeda-surface`
 * header: its base path already selects the admin instance.
 *
 * @example
 * ```tsx
 * import { signIn, useSession } from '@/lib/auth-client';
 *
 * // Sign in
 * const { data, error } = await signIn.email({
 *   email: 'user@example.com',
 *   password: 'password123'
 * });
 *
 * // Use session hook in a component
 * const { data: session, isPending } = useSession();
 * ```
 */
const authClient = createAuthClient({
    baseURL: getBaseURL(),
    basePath: ADMIN_AUTH_BASE_PATH,
    fetchOptions: {
        onError: ({ response }) => {
            if (response.status === 401) invalidateAuthSession();
        }
    }
});

/** Sign in with email/password (the admin instance has no social providers) */
export const signIn = {
    email: (...args: Parameters<typeof authClient.signIn.email>) =>
        withAuthSessionChange({ change: () => authClient.signIn.email(...args) }),
    // Required by the shared form interface. The admin has showOAuth=false.
    social: (...args: Parameters<typeof authClient.signIn.social>) =>
        withAuthSessionChange({ change: () => authClient.signIn.social(...args) })
};

/** Sign out and invalidate session */
export const signOut = (...args: Parameters<typeof authClient.signOut>) =>
    withAuthSessionChange({ change: () => authClient.signOut(...args) });

/** React hook for accessing current session state */
export const useSession = authClient.useSession;

/** Inferred session type from the Better Auth server config */
export type Session = typeof authClient.$Infer.Session;
