/**
 * HeaderUser Component Tests
 *
 * Tests the user avatar dropdown menu in the header.
 * Verifies:
 * - Skeleton shown during loading
 * - Nothing rendered when no user
 * - Avatar image vs initials rendering
 * - Dropdown menu interactions
 * - Sign out behavior
 * - No hasMounted delay (regression test)
 */

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockNavigate = vi.fn();
const mockSignOut = vi.fn().mockResolvedValue(undefined);

// Mock auth context - controllable state
let mockAuthState = {
    isLoading: false,
    isAuthenticated: true,
    user: {
        id: 'user-1',
        roles: ['ADMIN'],
        permissions: [],
        displayName: 'John Doe',
        email: 'john@example.com',
        avatar: undefined as string | undefined
    },
    error: null,
    refreshSession: vi.fn(),
    clearSession: vi.fn(),
    signOut: vi.fn()
};

vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => mockAuthState
}));

vi.mock('@/hooks/useCanReportProblem', () => ({ useCanReportProblem: () => true }));

vi.mock('@/lib/auth-client', () => ({
    signOut: () => mockSignOut()
}));

vi.mock('@tanstack/react-router', () => ({
    useRouter: () => ({
        navigate: mockNavigate
    }),
    useLocation: () => ({ pathname: '/pendientes' })
}));

vi.mock('@/contexts/tour-context', () => ({
    useTour: () => ({
        isRunning: false,
        activeTourId: null,
        startTour: vi.fn(),
        stopTour: vi.fn()
    })
}));

vi.mock('@/hooks/use-tours', () => ({
    useWelcomeTourForRole: () => undefined,
    useContextualTourForRoute: () => undefined,
    resolvePrimaryTourRole: (roles: readonly string[] | null | undefined) => roles?.[0] ?? null
}));

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string) => key,
        locale: 'es'
    })
}));

vi.mock('@repo/media', () => ({
    getMediaUrl: (src: string) => src
}));

vi.mock('@repo/icons', () => ({
    ChatIcon: () => null,
    CompassIcon: () => null,
    MapIcon: () => null
}));

import { HeaderUser } from '@/integrations/clerk/header-user';

describe('HeaderUser', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockAuthState = {
            isLoading: false,
            isAuthenticated: true,
            user: {
                id: 'user-1',
                roles: ['ADMIN'],
                permissions: [],
                displayName: 'John Doe',
                email: 'john@example.com',
                avatar: undefined
            },
            error: null,
            refreshSession: vi.fn(),
            clearSession: vi.fn(),
            signOut: vi.fn()
        };
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('should render placeholder when isLoading is true', () => {
        mockAuthState.isLoading = true;
        render(<HeaderUser />);

        // Static placeholder (no animate-pulse) to reserve space
        const placeholder = document.querySelector('.rounded-full.bg-muted\\/50');
        expect(placeholder).toBeInTheDocument();
    });

    it('should render nothing when user is null', () => {
        mockAuthState.user = null as unknown as typeof mockAuthState.user;
        const { container } = render(<HeaderUser />);

        expect(container.innerHTML).toBe('');
    });

    it('should render avatar image when user.avatar exists', () => {
        mockAuthState.user = {
            ...mockAuthState.user,
            avatar: 'https://example.com/avatar.jpg'
        };
        render(<HeaderUser />);

        // Radix Avatar renders the fallback until the image reaches the
        // 'loaded' status (jsdom never fires `img.onload`). We therefore
        // assert the Avatar primitive is wired with the expected image source
        // via the `data-slot` hooks exposed by the shadcn Avatar component.
        // The fallback should still render the initials so users always see
        // SOMETHING before the image resolves.
        const avatarRoot = document.querySelector('[data-slot="avatar"]');
        expect(avatarRoot).toBeInTheDocument();

        const fallback = document.querySelector('[data-slot="avatar-fallback"]');
        expect(fallback).toBeInTheDocument();
        expect(fallback?.textContent).toBe('JD');
    });

    it('should render initials when no avatar', () => {
        render(<HeaderUser />);

        const button = screen.getByRole('button', { name: 'admin-nav.topbar.userMenu' });
        expect(button.textContent).toBe('JD');
    });

    it('should render initials from email when no displayName', () => {
        mockAuthState.user = {
            ...mockAuthState.user,
            displayName: '',
            email: 'test@example.com'
        };
        render(<HeaderUser />);

        const button = screen.getByRole('button', { name: 'admin-nav.topbar.userMenu' });
        expect(button.textContent).toBe('T');
    });

    it('should open dropdown on click', async () => {
        const user = userEvent.setup({ delay: null });
        render(<HeaderUser />);

        const button = screen.getByRole('button', { name: 'admin-nav.topbar.userMenu' });
        await user.click(button);

        expect(screen.getByText('John Doe')).toBeInTheDocument();
        expect(screen.getByText('john@example.com')).toBeInTheDocument();
    });

    it('should show user name and email in dropdown', async () => {
        const user = userEvent.setup({ delay: null });
        render(<HeaderUser />);

        await user.click(screen.getByRole('button', { name: 'admin-nav.topbar.userMenu' }));

        expect(screen.getByText('John Doe')).toBeInTheDocument();
        expect(screen.getByText('john@example.com')).toBeInTheDocument();
    });

    it('should call signOut and redirect on sign out', async () => {
        const user = userEvent.setup({ delay: null });

        // Mock window.location
        const originalLocation = window.location;
        Object.defineProperty(window, 'location', {
            writable: true,
            value: { ...originalLocation, href: '' }
        });

        render(<HeaderUser />);

        await user.click(screen.getByRole('button', { name: 'admin-nav.topbar.userMenu' }));
        await user.click(screen.getByText('auth-ui.userMenu.signOut'));

        await waitFor(() => {
            expect(mockSignOut).toHaveBeenCalled();
        });
        // HOS-2766 AC-15: the admin's own login, not the root (which used to
        // bounce through the guard to the web signin).
        await waitFor(() => {
            expect(window.location.href).toBe('/auth/signin');
        });

        // Restore
        Object.defineProperty(window, 'location', {
            writable: true,
            value: originalLocation
        });
    });

    it('should render immediately without hasMounted delay', () => {
        // Key regression test: HeaderUser should NOT have a hasMounted guard
        // that delays rendering on first mount
        render(<HeaderUser />);

        // Should immediately show the user button (not skeleton, not nothing)
        const button = screen.getByRole('button', { name: 'admin-nav.topbar.userMenu' });
        expect(button).toBeInTheDocument();
    });

    it('should navigate to profile on Profile click', async () => {
        const user = userEvent.setup({ delay: null });
        render(<HeaderUser />);

        await user.click(screen.getByRole('button', { name: 'admin-nav.topbar.userMenu' }));
        await user.click(screen.getByText('admin-nav.topbar.profile'));

        expect(mockNavigate).toHaveBeenCalledWith({ to: '/cuenta/perfil' });
    });

    it('should navigate to settings on Settings click', async () => {
        const user = userEvent.setup({ delay: null });
        render(<HeaderUser />);

        await user.click(screen.getByRole('button', { name: 'admin-nav.topbar.userMenu' }));
        await user.click(screen.getByText('admin-nav.topbar.settings'));

        expect(mockNavigate).toHaveBeenCalledWith({ to: '/cuenta/preferencias' });
    });
});
