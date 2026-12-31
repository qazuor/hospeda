/**
 * Authentication context for the admin application.
 *
 * Provides centralized auth state using Better Auth's useSession hook,
 * enriched with the user's roles (HOS-296: a set, not a single scalar) and
 * permissions from the API. Replaces the previous auth context.
 *
 * @module auth-context
 */

import { createContext, type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { identifyUser, markVisitorAnonymous, resetUser } from '@/lib/analytics/umami-client';
import { fetchApi } from '@/lib/api/client';
import { signOut as authSignOut, useSession } from '@/lib/auth-client';
import type { AuthState as ServerAuthState } from '@/lib/auth-session';
import { invalidateAuthSession } from '@/lib/auth-session-cache';
import { ADMIN_SIGNIN_PATH } from '@/lib/auth-signin-redirect';
import { isSentryInitialized, setSentryUser } from '@/lib/sentry';
import { adminLogger } from '../utils/logger';

/**
 * User session data stored in context and session storage
 */
interface UserSession {
    id: string;
    /**
     * Every role the user holds (HOS-296). Replaces the former single `role`
     * scalar — an account can wear multiple hats (e.g. `HOST` + `USER`).
     * Sourced from `/api/v1/public/auth/me`'s `data.actor.roles`.
     */
    roles: readonly string[];
    permissions: string[];
    displayName?: string;
    email?: string;
    avatar?: string;
    emailVerified?: boolean;
}

/**
 * Authentication state
 */
interface AuthState {
    isLoading: boolean;
    isAuthenticated: boolean;
    user: UserSession | null;
    error: string | null;
}

/**
 * Authentication context methods
 */
export interface AuthContextValue extends AuthState {
    refreshSession: () => Promise<void>;
    clearSession: () => void;
    signOut: () => Promise<void>;
}

const HospedaAuthContext = createContext<AuthContextValue | null>(null);

/**
 * Session storage keys
 */
const SESSION_KEYS = {
    USER: 'hospeda_user_session',
    TIMESTAMP: 'hospeda_session_timestamp'
} as const;

/**
 * Session TTL (5 minutes)
 */
const SESSION_TTL = 5 * 60 * 1000;

/**
 * Get session from storage
 */
function getStoredSession(): { user: UserSession | null; isValid: boolean } {
    if (typeof window === 'undefined') {
        return { user: null, isValid: false };
    }

    try {
        const userStr = sessionStorage.getItem(SESSION_KEYS.USER);
        const timestampStr = sessionStorage.getItem(SESSION_KEYS.TIMESTAMP);

        if (!userStr || !timestampStr) {
            return { user: null, isValid: false };
        }

        const timestamp = Number.parseInt(timestampStr, 10);
        const isValid = Date.now() - timestamp < SESSION_TTL;

        if (!isValid) {
            clearStoredSession();
            return { user: null, isValid: false };
        }

        const parsed = JSON.parse(userStr) as Partial<UserSession> & Record<string, unknown>;
        // HOS-296: a session persisted under the OLD shape (`{ role: 'ADMIN' }`,
        // pre-multi-role) would otherwise hydrate with `roles === undefined` and
        // crash the first `.includes()` call downstream. The storage key is
        // unchanged across this migration, so a stale entry is a real
        // upgrade-path case, not a hypothetical one — default to `[]`.
        const user: UserSession = {
            ...(parsed as UserSession),
            roles: Array.isArray(parsed.roles) ? parsed.roles : []
        };
        return { user, isValid: true };
    } catch (error) {
        adminLogger.warn('Failed to parse stored session', error);
        clearStoredSession();
        return { user: null, isValid: false };
    }
}

/**
 * Store session in storage
 */
function storeSession(user: UserSession): void {
    if (typeof window === 'undefined') {
        return;
    }

    try {
        sessionStorage.setItem(SESSION_KEYS.USER, JSON.stringify(user));
        sessionStorage.setItem(SESSION_KEYS.TIMESTAMP, Date.now().toString());
    } catch (error) {
        adminLogger.warn('Failed to store session', error);
    }
}

/**
 * Clear stored session
 */
function clearStoredSession(): void {
    if (typeof window === 'undefined') {
        return;
    }

    try {
        sessionStorage.removeItem(SESSION_KEYS.USER);
        sessionStorage.removeItem(SESSION_KEYS.TIMESTAMP);
    } catch (error) {
        adminLogger.warn('Failed to clear stored session', error);
    }
}

/**
 * Fetch user session enrichment from API (roles, permissions)
 */
async function fetchUserSession(): Promise<UserSession | null> {
    try {
        adminLogger.debug('Fetching user session from API...');
        const response = await fetchApi<unknown>({
            path: '/api/v1/public/auth/me',
            method: 'GET'
        });

        if (response.status < 200 || response.status >= 300) {
            return null;
        }

        interface AuthMeResponse {
            success: boolean;
            data?: {
                isAuthenticated: boolean;
                actor?: {
                    id: string;
                    /** Every role the actor holds (HOS-296). Defaults to `[]` when absent. */
                    roles?: string[];
                    permissions?: string[];
                };
            };
        }
        const responseData = response.data as AuthMeResponse;

        if (
            responseData?.success &&
            responseData?.data?.isAuthenticated &&
            responseData?.data?.actor
        ) {
            const actor = responseData.data.actor;
            return {
                id: actor.id,
                roles: actor.roles ?? [],
                permissions: actor.permissions || []
            };
        }

        return null;
    } catch (error) {
        adminLogger.error(
            'Error fetching user session',
            error instanceof Error ? error.message : String(error)
        );
        return null;
    }
}

/**
 * AuthProvider component
 *
 * Uses Better Auth's useSession hook for authentication state,
 * enriched with role/permissions from the API.
 */
interface AuthProviderProps {
    children: ReactNode;
    /** Server-side auth state from beforeLoad for zero-flash hydration */
    initialAuthState?: ServerAuthState;
}

export function AuthProvider({ children, initialAuthState }: AuthProviderProps) {
    const { data: session, isPending: isSessionLoading } = useSession();

    const [authState, setAuthState] = useState<AuthState>(() => {
        // When server auth state is provided and authenticated, hydrate immediately (zero-flash)
        if (initialAuthState?.isAuthenticated && initialAuthState.userId) {
            return {
                isLoading: false,
                isAuthenticated: true,
                user: {
                    id: initialAuthState.userId,
                    roles: initialAuthState.roles ?? [],
                    permissions: [...initialAuthState.permissions],
                    displayName: initialAuthState.displayName ?? undefined,
                    email: initialAuthState.email ?? undefined,
                    avatar: initialAuthState.avatar ?? undefined,
                    emailVerified: initialAuthState.emailVerified
                },
                error: null
            };
        }

        if (typeof window === 'undefined') {
            return {
                isLoading: true,
                isAuthenticated: false,
                user: null,
                error: null
            };
        }

        const stored = getStoredSession();
        return {
            isLoading: true,
            isAuthenticated: stored.isValid && !!stored.user,
            user: stored.user,
            error: null
        };
    });

    /**
     * Refresh session from API
     */
    const refreshSession = useCallback(async (): Promise<void> => {
        try {
            setAuthState((prev) => ({ ...prev, isLoading: true, error: null }));

            const user = await fetchUserSession();

            if (user && session?.user) {
                const enrichedUser: UserSession = {
                    ...user,
                    displayName: session.user.name || user.displayName,
                    email: session.user.email || user.email,
                    avatar: session.user.image || user.avatar
                };

                storeSession(enrichedUser);
                setAuthState({
                    isLoading: false,
                    isAuthenticated: true,
                    user: enrichedUser,
                    error: null
                });
            } else {
                clearStoredSession();
                setAuthState({
                    isLoading: false,
                    isAuthenticated: false,
                    user: null,
                    error: null
                });
            }
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            setAuthState((prev) => ({
                ...prev,
                isLoading: false,
                error: errorMessage
            }));
        }
    }, [session]);

    /**
     * Clear session
     */
    const clearSession = useCallback((): void => {
        invalidateAuthSession();
        clearStoredSession();
        setAuthState({
            isLoading: false,
            isAuthenticated: false,
            user: null,
            error: null
        });
    }, []);

    /**
     * Sign out of the ADMIN session and land on the admin login (HOS-2766
     * AC-15). Only the admin cookie is cleared: the web session of the same
     * browser stays signed in. The navigation happens even when the call
     * fails, so the user is never left on a page that looks signed in.
     */
    const handleSignOut = useCallback(async (): Promise<void> => {
        try {
            clearSession();
            resetUser();
            await authSignOut();
        } catch (error) {
            adminLogger.error('Sign out error', error);
        }
        if (typeof window !== 'undefined') {
            window.location.href = ADMIN_SIGNIN_PATH;
        }
    }, [clearSession]);

    /**
     * Persist server-hydrated session to sessionStorage on mount.
     * This ensures subsequent navigations find a warm cache even
     * if they don't receive initialAuthState.
     */
    // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally runs once on mount with initial server data
    useEffect(() => {
        if (initialAuthState?.isAuthenticated && authState.user) {
            storeSession(authState.user);
        }
    }, []);

    /**
     * Sync with Better Auth session state
     */
    useEffect(() => {
        if (isSessionLoading) return;

        const isSignedIn = !!session?.user;

        if (isSignedIn && authState.user) {
            // Already hydrated from server.. enrich with Better Auth display data if missing
            const needsEnrich =
                !authState.user.displayName && !authState.user.email && !authState.user.avatar;
            if (needsEnrich && session?.user) {
                const enrichedUser: UserSession = {
                    ...authState.user,
                    displayName: session.user.name || authState.user.displayName,
                    email: session.user.email || authState.user.email,
                    avatar: session.user.image || authState.user.avatar
                };
                storeSession(enrichedUser);
                setAuthState((prev) => ({
                    ...prev,
                    isLoading: false,
                    user: enrichedUser
                }));
            } else {
                storeSession(authState.user);
                setAuthState((prev) => ({ ...prev, isLoading: false }));
            }
        } else if (isSignedIn && !authState.user) {
            const stored = getStoredSession();
            if (stored.isValid && stored.user) {
                setAuthState((prev) => ({
                    ...prev,
                    isLoading: false,
                    isAuthenticated: true,
                    user: stored.user
                }));
            } else {
                refreshSession();
            }
        } else if (!isSignedIn && authState.isAuthenticated) {
            clearSession();
        } else {
            setAuthState((prev) => ({ ...prev, isLoading: false }));
        }
    }, [
        isSessionLoading,
        session,
        authState.user,
        authState.isAuthenticated,
        clearSession,
        refreshSession
    ]);

    /**
     * Attach the id of the authenticated user to Sentry, and nothing else of
     * that person, so error events can be cross-referenced with an account
     * during support/bug triage. Clears the Sentry user context on logout (`isAuthenticated` flips back to false).
     * No-ops when Sentry is not initialized (dev, or missing DSN).
     */
    useEffect(() => {
        if (!isSentryInitialized()) return;

        if (authState.isAuthenticated && authState.user) {
            setSentryUser({ id: authState.user.id });
        } else {
            setSentryUser(null);
        }
    }, [authState.isAuthenticated, authState.user]);

    /**
     * Handle session expiration
     */
    useEffect(() => {
        if (!authState.isAuthenticated) return;

        const checkSessionExpiration = () => {
            const stored = getStoredSession();
            if (!stored.isValid && authState.isAuthenticated) {
                refreshSession();
            }
        };

        const interval = setInterval(checkSessionExpiration, 60 * 1000);
        return () => clearInterval(interval);
    }, [authState.isAuthenticated, refreshSession]);

    /**
     * Identify the staff user in Umami once the session has
     * resolved. Only the staff user id is sent (OQ-5): never an email, email
     * domain or roles. The counterpart `resetUser()` call lives in
     * `handleSignOut`, not here, so this effect never needs to distinguish
     * "not yet loaded" from "signed out".
     *
     * The document's first Umami pageview waits for this effect (HOS-2119,
     * `UmamiPageviews`): `identifyUser` releases it once the identify went
     * out, and a session that resolved without a user releases it through
     * `markVisitorAnonymous`, so it never waits for the timeout.
     */
    useEffect(() => {
        if (authState.isAuthenticated && authState.user) {
            identifyUser(authState.user.id);
            return;
        }
        if (!authState.isLoading) markVisitorAnonymous();
    }, [authState.isAuthenticated, authState.isLoading, authState.user]);

    const contextValue = useMemo<AuthContextValue>(
        () => ({
            ...authState,
            refreshSession,
            clearSession,
            signOut: handleSignOut
        }),
        [authState, refreshSession, clearSession, handleSignOut]
    );

    return (
        <HospedaAuthContext.Provider value={contextValue}>{children}</HospedaAuthContext.Provider>
    );
}

export { HospedaAuthContext as AuthContext };
