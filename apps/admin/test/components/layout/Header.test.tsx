/**
 * Tests for Header Component (SPEC-154 T-027 migration)
 *
 * Tests the main navigation header (Level 1) driven by the NEW
 * config-driven IA system:
 * 1. Renders without the old getHeaderNavItems / useCurrentSectionId system
 * 2. Renders <MainMenu /> in the desktop nav slot
 * 3. Renders <QuickCreate /> in the right-side actions
 * 4. Shows <CommandPalette /> when roleConfig.topbar.showSearch is true
 * 5. Hides <CommandPalette /> when roleConfig.topbar.showSearch is false
 * 6. Mobile hamburger calls openMobile / closeMobile from sidebar context
 * 7. Notifications dropdown toggle
 * 8. Profile and settings links
 * 9. Renders AuthHeader (user menu)
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePendingWork } from '@/features/pending-work/hooks/usePendingWork';

const { fetchPending } = vi.hoisted(() => ({ fetchPending: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi: fetchPending }));

// ── TanStack Router mock ──────────────────────────────────────────────────────
vi.mock('@tanstack/react-router', () => ({
    Link: ({
        to,
        children,
        className,
        ...props
    }: {
        to: string;
        children: ReactNode;
        className?: string;
        [k: string]: unknown;
    }) => (
        <a
            href={to}
            className={className}
            {...props}
        >
            {children}
        </a>
    ),
    useRouter: () => ({
        subscribe: vi.fn(() => vi.fn())
    }),
    useLocation: () => ({ pathname: '/pendientes' })
}));

// ── Translations mock ─────────────────────────────────────────────────────────
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string, params?: { count: number }) => (params ? `${key}:${params.count}` : key),
        locale: 'es'
    })
}));

// ── Sidebar context mock ──────────────────────────────────────────────────────
const mockOpenMobile = vi.fn();
const mockCloseMobile = vi.fn();
let mockIsMobileOpen = false;

vi.mock('@/contexts/sidebar-context', () => ({
    useSidebarContext: () => ({
        openMobile: mockOpenMobile,
        closeMobile: mockCloseMobile,
        isMobileOpen: mockIsMobileOpen,
        isCollapsed: false
    })
}));

// ── useCurrentRoleConfig mock ─────────────────────────────────────────────────
type MockTopbar = { showSearch?: boolean };
type MockRoleConfig = { topbar?: MockTopbar } | undefined;
let mockRoleConfig: MockRoleConfig = { topbar: { showSearch: true } };

vi.mock('@/hooks/use-current-role-config', () => ({
    useCurrentRoleConfig: () => mockRoleConfig
}));

// ── MainMenu mock ─────────────────────────────────────────────────────────────
vi.mock('@/components/layout/main-menu/MainMenu', () => ({
    MainMenu: () => <nav data-testid="main-menu">MainMenu</nav>
}));

// ── QuickCreate mock ──────────────────────────────────────────────────────────
vi.mock('@/components/layout/quick-create/QuickCreate', () => ({
    QuickCreate: () => <button data-testid="quick-create">QuickCreate</button>
}));

// ── CommandPalette mock ───────────────────────────────────────────────────────
vi.mock('@/components/search/CommandPalette', () => ({
    CommandPalette: () => <div data-testid="command-palette">CommandPalette</div>
}));

// ── Icons mock ────────────────────────────────────────────────────────────────
vi.mock('@repo/icons', () => ({
    MenuIcon: ({ className }: { className?: string }) => (
        <span
            data-testid="menu-icon"
            className={className}
        >
            Menu
        </span>
    ),
    NotificationIcon: ({ className }: { className?: string }) => (
        <span
            data-testid="notification-icon"
            className={className}
        >
            Notification
        </span>
    ),
    UserIcon: ({ className }: { className?: string }) => (
        <span
            data-testid="user-icon"
            className={className}
        >
            User
        </span>
    ),
    SettingsIcon: ({ className }: { className?: string }) => (
        <span
            data-testid="settings-icon"
            className={className}
        >
            Settings
        </span>
    )
}));

// ── AuthHeader mock ───────────────────────────────────────────────────────────
vi.mock('@/integrations/clerk/header-user', () => ({
    HeaderUser: () => <div data-testid="auth-header">AuthHeader</div>
}));

// ── WhatsNewBadge mock ────────────────────────────────────────────────────────
// WhatsNewBadge calls useWhatsNew → TanStack useQuery, which requires a
// QueryClientProvider. Isolate with a stub matching the existing pattern (SPEC-175).
vi.mock('@/components/whats-new/WhatsNewBadge', () => ({
    WhatsNewBadge: () => <button data-testid="whats-new-badge">WhatsNew</button>
}));

// Import after mocks
import { Header } from '@/components/layout/header/Header';

function renderHeader() {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, enabled: false } }
    });
    return render(
        <QueryClientProvider client={client}>
            <Header />
        </QueryClientProvider>
    );
}

describe('Header', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockIsMobileOpen = false;
        mockRoleConfig = { topbar: { showSearch: true } };
    });

    // ── rendering ─────────────────────────────────────────────────────────────

    describe('rendering', () => {
        it('should render the header element', () => {
            renderHeader();

            expect(screen.getByRole('banner')).toBeInTheDocument();
        });

        it('should render MainMenu component', () => {
            renderHeader();

            expect(screen.getByTestId('main-menu')).toBeInTheDocument();
        });

        it('should render QuickCreate component', () => {
            renderHeader();

            expect(screen.getByTestId('quick-create')).toBeInTheDocument();
        });

        it('should render AuthHeader user menu', () => {
            renderHeader();

            expect(screen.getByTestId('auth-header')).toBeInTheDocument();
        });

        it('should render logo/brand link to /pendientes', () => {
            renderHeader();

            const logoLink = screen.getByRole('link', {
                name: /hospeda admin/i
            });
            expect(logoLink).toHaveAttribute('href', '/pendientes');
            expect(screen.getByText('Hospeda')).toBeVisible();
            expect(screen.getByText('admin-nav.topbar.admin')).toHaveClass('text-muted-foreground');
            expect(logoLink.querySelectorAll('img')).toHaveLength(1);
            expect(logoLink.querySelector('img')).toHaveAttribute('alt', '');
            expect(logoLink.querySelector('img')).toHaveAttribute('aria-hidden', 'true');
        });

        it('should render notification icon', () => {
            renderHeader();

            expect(screen.getByTestId('notification-icon')).toBeInTheDocument();
        });
    });

    // ── CommandPalette visibility ─────────────────────────────────────────────

    describe('CommandPalette visibility', () => {
        it('should render CommandPalette when topbar.showSearch is true', () => {
            mockRoleConfig = { topbar: { showSearch: true } };

            renderHeader();

            expect(screen.getByTestId('command-palette')).toBeInTheDocument();
        });

        it('should NOT render CommandPalette when topbar.showSearch is false', () => {
            mockRoleConfig = { topbar: { showSearch: false } };

            renderHeader();

            expect(screen.queryByTestId('command-palette')).not.toBeInTheDocument();
        });

        it('should render CommandPalette when roleConfig is undefined (defaults to true)', () => {
            mockRoleConfig = undefined;

            renderHeader();

            // Default showSearch is true when roleConfig is missing
            expect(screen.getByTestId('command-palette')).toBeInTheDocument();
        });

        it('should render CommandPalette when topbar is missing (defaults to true)', () => {
            mockRoleConfig = {};

            renderHeader();

            expect(screen.getByTestId('command-palette')).toBeInTheDocument();
        });
    });

    // ── mobile menu toggle ────────────────────────────────────────────────────

    describe('mobile menu toggle', () => {
        it('should render mobile menu button with toggleMenu aria-label', () => {
            renderHeader();

            const menuButton = screen.getByRole('button', {
                name: 'admin-common.aria.toggleMenu'
            });
            expect(menuButton).toBeInTheDocument();
        });

        it('should call openMobile when menu button clicked and sidebar is closed', async () => {
            const user = userEvent.setup({ delay: null });
            mockIsMobileOpen = false;

            renderHeader();

            const menuButton = screen.getByRole('button', {
                name: 'admin-common.aria.toggleMenu'
            });
            await user.click(menuButton);

            expect(mockOpenMobile).toHaveBeenCalledTimes(1);
            expect(mockCloseMobile).not.toHaveBeenCalled();
        });

        it('should call closeMobile when menu button clicked and sidebar is open', async () => {
            const user = userEvent.setup({ delay: null });
            mockIsMobileOpen = true;

            renderHeader();

            const menuButton = screen.getByRole('button', {
                name: 'admin-common.aria.toggleMenu'
            });
            await user.click(menuButton);

            expect(mockCloseMobile).toHaveBeenCalledTimes(1);
            expect(mockOpenMobile).not.toHaveBeenCalled();
        });
    });

    // ── notifications ─────────────────────────────────────────────────────────

    describe('pending work bell', () => {
        it.each([
            0, 1
        ])('shares the inbox request with %i unreadable queues', async (unreadable) => {
            fetchPending.mockResolvedValueOnce({
                data: {
                    generatedAt: '2026-01-01T00:00:00Z',
                    queues: [
                        { key: 'eventModeration', status: 'ok', count: 12, oldestAt: null },
                        ...(unreadable
                            ? [
                                  {
                                      key: 'postModeration',
                                      status: 'unavailable',
                                      count: null,
                                      oldestAt: null
                                  }
                              ]
                            : [])
                    ]
                }
            });
            const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
            function InboxObserver() {
                const { data } = usePendingWork();
                return <output>{data?.knownTotal}</output>;
            }
            render(
                <QueryClientProvider client={client}>
                    <Header />
                    <InboxObserver />
                </QueryClientProvider>
            );
            const label = unreadable ? 'bellIncomplete' : 'bellTotal';
            const link = await screen.findByRole('link', {
                name: `admin-pages.pendingWork.${label}:12`
            });
            expect(link).toHaveAttribute('href', '/pendientes');
            expect(link).toHaveAttribute('data-tour', 'notifications');
            expect(link).toHaveTextContent(unreadable ? '12+' : '12');
            expect(screen.getByRole('status')).toHaveTextContent('12');
            expect(fetchPending).toHaveBeenCalledTimes(1);
        });
    });

    // ── profile and settings links ────────────────────────────────────────────

    describe('profile and settings links', () => {
        it('should render profile link to /me/profile', () => {
            renderHeader();

            const profileLink = screen.getByRole('link', {
                name: 'admin-common.aria.profile'
            });
            expect(profileLink).toHaveAttribute('href', '/cuenta/perfil');
        });

        it('should render settings link to /me/settings', () => {
            renderHeader();

            const settingsLink = screen.getByRole('link', {
                name: 'admin-common.aria.settings'
            });
            expect(settingsLink).toHaveAttribute('href', '/cuenta/preferencias');
        });
    });

    // ── no old system references ──────────────────────────────────────────────

    describe('no old system', () => {
        it('should NOT render individual nav items from old getHeaderNavItems', () => {
            renderHeader();

            // Old system injected items like 'admin-menu.dashboard' directly.
            // The NEW system delegates to MainMenu which is mocked as a single
            // <nav data-testid="main-menu"> — no individual labels visible.
            expect(screen.queryByText('admin-menu.dashboard')).not.toBeInTheDocument();
            expect(screen.queryByText('admin-menu.content')).not.toBeInTheDocument();
        });
    });
});
