import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AuthState } from '@/lib/auth-session';
import { routeTree } from '@/routeTree.gen';

vi.unmock('@tanstack/react-router');
vi.unmock('@repo/icons');
vi.mock('@/components/DevtoolsGate', () => ({ DevtoolsGate: () => null }));
vi.mock('@/components/feedback/AdminFeedbackHeadlessHost', () => ({
    AdminFeedbackHeadlessHost: () => null
}));
vi.mock('@/components/layout/AppLayout', () => ({
    AppLayout: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/hooks/newsletter', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/hooks/newsletter')>()),
    useNewsletterCampaigns: () => ({ data: { items: [] } })
}));
vi.mock('@/lib/auth-session', () => ({
    fetchAuthSession: async (): Promise<AuthState> => ({
        userId: 'test-admin',
        isAuthenticated: true,
        roles: [RoleEnum.SUPER_ADMIN],
        permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.NEWSLETTER_CAMPAIGN_VIEW],
        passwordChangeRequired: false,
        displayName: null,
        email: null,
        avatar: null,
        emailVerified: true,
        languageWeb: null,
        languageAdmin: null
    })
}));

function renderAt({ path }: { readonly path: string }) {
    const router = createRouter({
        routeTree,
        history: createMemoryHistory({ initialEntries: [path] }),
        scrollRestoration: false
    });
    render(<RouterProvider router={router} />);
    return { router };
}

describe('retired admin routes', () => {
    it.each([
        '/social',
        '/social/posts',
        '/social/posts/example',
        '/social/audiences',
        '/social/batches',
        '/social/campaigns',
        '/social/credentials',
        '/social/footers',
        '/social/hashtags',
        '/social/integration-config',
        '/social/platform-formats',
        '/social/settings',
        '/social/unregistered/nested'
    ])('renders 404 at %s', async (path) => {
        const { router } = renderAt({ path });

        expect(await screen.findByRole('heading', { name: '404' })).toBeInTheDocument();
        expect(router.state.location.pathname).toBe(path);
    });

    it('does not register a social route in the generated tree', () => {
        const router = createRouter({ routeTree });

        expect(
            Object.keys(router.routesByPath).filter((path) => /^\/social(?:\/|$)/.test(path))
        ).toEqual([]);
    });

    it('still opens newsletter campaigns', async () => {
        const path = '/newsletter/campaigns';
        const { router } = renderAt({ path });

        expect(
            await screen.findByRole('heading', { name: 'admin-newsletter.campaigns.title' })
        ).toBeInTheDocument();
        expect(router.state.location.pathname).toBe(path);
    });
});
