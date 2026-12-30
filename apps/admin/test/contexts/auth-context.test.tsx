/**
 * Tests for the analytics/observability side effects wired into
 * auth-context.tsx:
 *
 * - Sentry user-context wiring: only the id of the authenticated user is
 *   attached to Sentry (HOS-3918), and it is cleared when the user is no longer
 *   authenticated (logout).
 * - Umami identify/reset wiring: identifying the staff user once the
 *   session resolves, and clearing the identity on sign-out.
 *
 * Scope: only these two effects. The rest of AuthProvider's session-sync
 * behavior already has coverage elsewhere (HeaderUser tests).
 */

import { fireEvent, render, waitFor } from '@testing-library/react';
import { memo, type ReactNode, useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, AuthProvider } from '@/contexts/auth-context';

// `@/hooks/use-auth-context` is globally stubbed in test/setup.tsx (a fixed
// authenticated-ADMIN shape with no `signOut`, for page-level tests), so the
// sign-out test below reads `AuthContext` directly via `useContext` instead
// of going through that mocked hook.

const mockUseSession = vi.fn();
const mockAuthSignOut = vi.fn().mockResolvedValue(undefined);
const isSentryInitializedMock = vi.fn(() => true);
const setSentryUserMock = vi.fn();
const mockIdentifyUser = vi.fn();
const mockResetUser = vi.fn();
const mockMarkVisitorAnonymous = vi.fn();

vi.mock('@/lib/auth-client', () => ({
    useSession: () => mockUseSession(),
    signOut: () => mockAuthSignOut()
}));

vi.mock('@/lib/api/client', () => ({
    fetchApi: vi.fn().mockResolvedValue({ status: 200, data: { success: false } })
}));

vi.mock('@/lib/sentry', () => ({
    isSentryInitialized: () => isSentryInitializedMock(),
    setSentryUser: (user: unknown) => setSentryUserMock(user)
}));

vi.mock('@/lib/analytics/umami-client', () => ({
    identifyUser: (...args: unknown[]) => mockIdentifyUser(...args),
    markVisitorAnonymous: () => mockMarkVisitorAnonymous(),
    resetUser: () => mockResetUser()
}));

vi.mock('../../src/utils/logger', () => ({
    adminLogger: {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn()
    }
}));

const AUTHENTICATED_SERVER_STATE = {
    userId: 'staff-1',
    isAuthenticated: true,
    roles: ['ADMIN'],
    permissions: ['some.permission'],
    passwordChangeRequired: false,
    displayName: 'Staff Member',
    email: 'staff@hospeda.com.ar',
    avatar: null,
    emailVerified: true,
    languageWeb: null
};

/** Minimal consumer exposing `signOut` behind a button, mirroring how real
 *  header components trigger sign-out (see integrations/header-user.tsx). */
function SignOutButton() {
    const ctx = useContext(AuthContext);
    const signOut = ctx?.signOut;
    return (
        <button
            type="button"
            onClick={() => {
                void signOut?.();
            }}
        >
            sign out
        </button>
    );
}

function Consumer() {
    const ctx = useContext(AuthContext);
    return <div data-testid="authed">{String(ctx?.isAuthenticated)}</div>;
}

it('does not render a memoized session consumer again on an unrelated parent render', () => {
    mockUseSession.mockReturnValue({ data: null, isPending: true });
    const renders = vi.fn();
    const SessionConsumer = memo(function SessionConsumer() {
        const context = useContext(AuthContext);
        renders(context?.isAuthenticated);
        return null;
    });
    const { rerender } = render(
        <AuthProvider initialAuthState={AUTHENTICATED_SERVER_STATE}>
            <SessionConsumer />
        </AuthProvider>
    );
    expect(renders).toHaveBeenCalledWith(true);
    const count = renders.mock.calls.length;
    rerender(
        <AuthProvider initialAuthState={AUTHENTICATED_SERVER_STATE}>
            <SessionConsumer />
        </AuthProvider>
    );
    expect(renders).toHaveBeenCalledTimes(count);
});

function renderWithProvider(
    children: ReactNode,
    initialAuthState?: Parameters<typeof AuthProvider>[0]['initialAuthState']
) {
    return render(<AuthProvider initialAuthState={initialAuthState}>{children}</AuthProvider>);
}

describe('AuthProvider — Sentry user context wiring', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        sessionStorage.clear();
        isSentryInitializedMock.mockReturnValue(true);
        mockUseSession.mockReturnValue({ data: null, isPending: false });
    });

    afterEach(() => {
        sessionStorage.clear();
    });

    it('attaches only the user id to Sentry when authenticated (HOS-3918)', async () => {
        renderWithProvider(<Consumer />, {
            userId: 'user-123',
            isAuthenticated: true,
            roles: ['admin'],
            permissions: [],
            passwordChangeRequired: false,
            displayName: 'Jane Doe',
            email: 'jane.doe@example.com',
            avatar: null,
            emailVerified: true,
            // Sentry-wiring test only — no assertion here touches locale
            // resolution, so no account preference needs to be asserted.
            languageWeb: null
        });

        await waitFor(() => {
            expect(setSentryUserMock).toHaveBeenCalledWith({ id: 'user-123' });
        });
    });

    it('clears the Sentry user when there is no authenticated session', async () => {
        renderWithProvider(<Consumer />);

        await waitFor(() => {
            expect(setSentryUserMock).toHaveBeenCalledWith(null);
        });
    });

    it('does not touch Sentry when it is not initialized', async () => {
        isSentryInitializedMock.mockReturnValue(false);

        renderWithProvider(<Consumer />, {
            userId: 'user-123',
            isAuthenticated: true,
            roles: ['admin'],
            permissions: [],
            passwordChangeRequired: false,
            displayName: 'Jane Doe',
            email: 'jane.doe@example.com',
            avatar: null,
            emailVerified: true,
            // Sentry-wiring test only — no assertion here touches locale
            // resolution, so no account preference needs to be asserted.
            languageWeb: null
        });

        await waitFor(() => {
            expect(mockUseSession).toHaveBeenCalled();
        });
        expect(setSentryUserMock).not.toHaveBeenCalled();
    });
});

describe('AuthProvider — Umami identify/reset wiring', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // AuthProvider persists to sessionStorage (SESSION_KEYS.USER) so a
        // prior test's authenticated state does not leak into the next one.
        sessionStorage.clear();
        isSentryInitializedMock.mockReturnValue(true);
        mockUseSession.mockReturnValue({
            data: {
                user: {
                    id: 'staff-1',
                    email: 'staff@hospeda.com.ar',
                    name: 'Staff Member',
                    image: null
                },
                session: {}
            },
            isPending: false
        });
        mockAuthSignOut.mockResolvedValue(undefined);
    });

    afterEach(() => {
        sessionStorage.clear();
        vi.restoreAllMocks();
    });

    it('calls identifyUser with the staff id only (never email or roles) once resolved', async () => {
        render(
            <AuthProvider initialAuthState={AUTHENTICATED_SERVER_STATE}>
                <div />
            </AuthProvider>
        );

        await waitFor(() => {
            expect(mockIdentifyUser).toHaveBeenCalled();
        });
        expect(mockIdentifyUser.mock.calls).toEqual([['staff-1']]);
    });

    it('does NOT call identifyUser when there is no authenticated user', () => {
        mockUseSession.mockReturnValue({ data: null, isPending: false });

        render(
            <AuthProvider>
                <div />
            </AuthProvider>
        );

        expect(mockIdentifyUser).not.toHaveBeenCalled();
    });

    it('releases the first Umami pageview as anonymous once the session resolves without a user', async () => {
        // Arrange
        mockUseSession.mockReturnValue({ data: null, isPending: false });

        // Act
        render(
            <AuthProvider>
                <div />
            </AuthProvider>
        );

        // Assert
        await waitFor(() => expect(mockMarkVisitorAnonymous).toHaveBeenCalled());
        expect(mockIdentifyUser).not.toHaveBeenCalled();
    });

    it('does NOT mark an authenticated staff member anonymous', async () => {
        // Arrange / Act
        render(
            <AuthProvider initialAuthState={AUTHENTICATED_SERVER_STATE}>
                <div />
            </AuthProvider>
        );

        // Assert
        await waitFor(() => expect(mockIdentifyUser).toHaveBeenCalled());
        expect(mockMarkVisitorAnonymous).not.toHaveBeenCalled();
    });

    it('calls resetUser when signOut() is invoked from the context', async () => {
        const { getByRole } = render(
            <AuthProvider initialAuthState={AUTHENTICATED_SERVER_STATE}>
                <SignOutButton />
            </AuthProvider>
        );

        await waitFor(() => {
            expect(mockIdentifyUser).toHaveBeenCalled();
        });

        fireEvent.click(getByRole('button', { name: 'sign out' }));

        await waitFor(() => {
            expect(mockResetUser).toHaveBeenCalledTimes(1);
        });
    });

    describe('sign-out destination (HOS-2766 AC-15)', () => {
        const originalLocation = window.location;

        beforeEach(() => {
            Object.defineProperty(window, 'location', {
                configurable: true,
                writable: true,
                value: { ...originalLocation, href: '' }
            });
        });

        afterEach(() => {
            Object.defineProperty(window, 'location', {
                configurable: true,
                writable: true,
                value: originalLocation
            });
        });

        it('lands on the admin signin after signing out of the admin session', async () => {
            const { getByRole } = render(
                <AuthProvider initialAuthState={AUTHENTICATED_SERVER_STATE}>
                    <SignOutButton />
                </AuthProvider>
            );

            fireEvent.click(getByRole('button', { name: 'sign out' }));

            await waitFor(() => {
                expect(window.location.href).toBe('/auth/signin');
            });
            expect(mockAuthSignOut).toHaveBeenCalledTimes(1);
        });

        it('still lands on the admin signin when the sign-out call fails', async () => {
            mockAuthSignOut.mockRejectedValueOnce(new Error('network'));
            const { getByRole } = render(
                <AuthProvider initialAuthState={AUTHENTICATED_SERVER_STATE}>
                    <SignOutButton />
                </AuthProvider>
            );

            fireEvent.click(getByRole('button', { name: 'sign out' }));

            await waitFor(() => {
                expect(window.location.href).toBe('/auth/signin');
            });
        });
    });
});
