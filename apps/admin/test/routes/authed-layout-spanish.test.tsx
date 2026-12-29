/**
 * AC-F3-5.1 (HOS-3671): the authed layout mounts the panel with no locale provider,
 * and an argument-less `useTranslations()` answers in Spanish from the first render,
 * even with the browser in English. Runs the real `/_authed` route with the real
 * translations; only the session read and the panel chrome are replaced.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider
} from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTranslations } from '@/hooks/use-translations';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/components/layout/AppLayout', () => ({
    AppLayout: ({ children }: { readonly children: ReactNode }) => (
        <div data-testid="panel">{children}</div>
    )
}));
vi.mock('@/contexts/auth-context', () => ({
    AuthProvider: ({ children }: { readonly children: ReactNode }) => children
}));
vi.mock('@/lib/auth-session', () => ({
    fetchAuthSession: async () => ({
        userId: 'u1',
        isAuthenticated: true,
        roles: [RoleEnum.SUPER_ADMIN],
        permissions: [PermissionEnum.ACCESS_PANEL_ADMIN],
        passwordChangeRequired: false,
        displayName: null,
        email: null,
        avatar: null,
        emailVerified: true,
        languageWeb: 'en'
    }),
    UNREADABLE_STATE: { isAuthenticated: false, permissions: [], roles: [], isUnreadable: true }
}));

const { Route: AuthedRoute } = await import('@/routes/_authed');

beforeEach(() => {
    vi.stubGlobal('scrollTo', vi.fn());
    vi.spyOn(window.navigator, 'language', 'get').mockReturnValue('en-US');
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it('shows the panel in Spanish, with no locale provider, from the first render', async () => {
    const renders: Array<{ locale: string; text: string }> = [];
    const root = createRootRoute();
    const authedOptions = AuthedRoute.options as any;
    const authed = createRoute({ ...authedOptions, id: '_authed', getParentRoute: () => root });
    const page = createRoute({
        getParentRoute: () => authed,
        path: '/page',
        component: function Page() {
            const { t, locale } = useTranslations();
            const text = t('admin-common.unsavedChanges.title');
            renders.push({ locale, text });
            return <p>{text}</p>;
        }
    });
    const router = createRouter({
        routeTree: root.addChildren([authed.addChildren([page])]),
        history: createMemoryHistory({ initialEntries: ['/page'] })
    });
    render(<RouterProvider router={router} />);

    expect(await screen.findByText('Cambios sin guardar')).toBeInTheDocument();
    expect(screen.getByTestId('panel')).toBeInTheDocument();
    expect(renders[0]).toEqual({
        locale: 'es',
        text: 'Cambios sin guardar'
    });
});
