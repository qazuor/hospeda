/**
 * @file MainMenu.test.tsx
 * @description HOS-2756 AC-8..AC-12: the one mobile «Menú». Anonymous vs
 * signed-in content, the badge and its aria-label, the 99+ cap, `partial`
 * handling, the 401 fallback and the pending-items cache.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    MainMenu,
    type MainMenuProps
} from '../../../../src/components/shared/navigation/MainMenu.client';
import {
    PENDING_ITEMS_CACHE_KEY,
    writeCachedPendingItems
} from '../../../../src/lib/pending-items-cache';

type Hint = { id: string; name: string; email: string; avatarUrl?: string } | null;

const mocks = vi.hoisted(() => ({
    user: null as Hint,
    isResolved: true,
    getPending: vi.fn(),
    clearAuthMe: vi.fn()
}));

vi.mock('../../../../src/hooks/use-account-permissions', () => ({
    useAccountPermissions: () => ({
        user: mocks.user,
        isResolved: mocks.isResolved,
        permissions: [],
        roles: []
    })
}));
vi.mock('../../../../src/lib/api/endpoints-protected', () => ({
    pendingItemsApi: { get: () => mocks.getPending() }
}));
vi.mock('../../../../src/lib/auth-cache', async (original) => ({
    ...(await original<typeof import('../../../../src/lib/auth-cache')>()),
    clearCachedAuthMe: () => mocks.clearAuthMe()
}));
vi.mock('../../../../src/components/shared/preferences/LanguageSwitcher.client', () => ({
    LanguageSwitcher: () => <div data-testid="language-switcher" />
}));
vi.mock('../../../../src/components/shared/preferences/ThemeControl.client', () => ({
    ThemeControl: () => <div data-testid="theme-control" />
}));

const NAV_ITEMS: MainMenuProps['navItems'] = [
    { label: 'Alojamientos', href: '/es/alojamientos/' },
    {
        label: 'Comer y salir',
        href: '/es/comer-y-salir/',
        children: [{ label: 'Gastronomía', href: '/es/comer-y-salir/gastronomia/' }]
    },
    { label: 'Contacto', href: '/es/contacto/' }
];
const ANA = { id: 'u1', name: 'Ana García', email: 'ana@example.com' };

function pendingResponse({
    total,
    partial = false
}: {
    readonly total: number;
    readonly partial?: boolean;
}) {
    return {
        ok: true as const,
        data: {
            total,
            partial,
            items:
                total > 0
                    ? [
                          {
                              kind: 'owner_unread_messages' as const,
                              count: total,
                              href: '/mi-cuenta/consultas-propietario',
                              severity: 'warning' as const
                          }
                      ]
                    : []
        }
    };
}

function renderMenu({ user = null }: { readonly user?: Hint } = {}) {
    mocks.user = user;
    return render(
        <MainMenu
            locale="es"
            navItems={NAV_ITEMS}
            currentPath="/es/"
            initialUser={user}
        />
    );
}
function trigger() {
    return document.querySelector('[data-main-menu-trigger]') as HTMLButtonElement;
}
function openMenu() {
    fireEvent.click(trigger());
    return screen.getByRole('dialog');
}

describe('MainMenu', () => {
    beforeEach(() => {
        sessionStorage.clear();
        window.history.replaceState({}, '', '/es/');
        mocks.user = null;
        mocks.isResolved = true;
        mocks.getPending.mockReset();
        mocks.clearAuthMe.mockReset();
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('trigger', () => {
        it('shows the word «Menú», no badge and the plain label for a guest (AC-8)', () => {
            renderMenu();

            expect(trigger()).toHaveTextContent('Menú');
            expect(trigger()).toHaveAttribute('aria-label', 'Abrir menú');
            expect(document.querySelector('[data-main-menu-badge]')).toBeNull();
            expect(mocks.getPending).not.toHaveBeenCalled();
        });

        it('shows the count and the counted aria-label for a host with 4 pending (AC-10)', async () => {
            mocks.getPending.mockResolvedValue(pendingResponse({ total: 4 }));
            renderMenu({ user: ANA });

            await waitFor(() =>
                expect(trigger()).toHaveAttribute(
                    'aria-label',
                    'Abrir menú, tenés 4 cosas para atender'
                )
            );
            expect(document.querySelector('[data-main-menu-badge]')).toHaveTextContent('4');
        });

        it('uses the singular form for one pending item', async () => {
            mocks.getPending.mockResolvedValue(pendingResponse({ total: 1 }));
            renderMenu({ user: ANA });

            await waitFor(() =>
                expect(trigger()).toHaveAttribute(
                    'aria-label',
                    'Abrir menú, tenés 1 cosa para atender'
                )
            );
        });

        it('caps the badge at 99+', async () => {
            mocks.getPending.mockResolvedValue(pendingResponse({ total: 250 }));
            renderMenu({ user: ANA });

            await waitFor(() =>
                expect(document.querySelector('[data-main-menu-badge]')).toHaveTextContent('99+')
            );
        });

        it('shows nothing for a partial answer with total 0', async () => {
            mocks.getPending.mockResolvedValue(pendingResponse({ total: 0, partial: true }));
            renderMenu({ user: ANA });

            await waitFor(() => expect(mocks.getPending).toHaveBeenCalled());
            expect(document.querySelector('[data-main-menu-badge]')).toBeNull();
            expect(trigger()).toHaveAttribute('aria-label', 'Abrir menú');
        });

        it('exposes aria-expanded and an aria-controls that points at the open panel', () => {
            renderMenu();
            expect(trigger()).toHaveAttribute('aria-expanded', 'false');

            const dialog = openMenu();

            expect(trigger()).toHaveAttribute('aria-expanded', 'true');
            expect(dialog.id).toBe(trigger().getAttribute('aria-controls'));
        });
    });

    describe('anonymous content (AC-11)', () => {
        it('lists welcome, auth buttons, site rows, publish rows, language and theme', () => {
            renderMenu();
            const dialog = within(openMenu());

            expect(dialog.getByText('Bienvenido')).toBeInTheDocument();
            expect(dialog.getByRole('link', { name: 'Iniciar sesión' })).toHaveAttribute(
                'href',
                '/es/auth/signin/'
            );
            expect(dialog.getByRole('link', { name: 'Crear cuenta' })).toHaveAttribute(
                'href',
                '/es/auth/signup/'
            );
            expect(dialog.getByText('El sitio')).toBeInTheDocument();
            expect(dialog.getByRole('link', { name: 'Alojamientos' })).toHaveAttribute(
                'href',
                '/es/alojamientos/'
            );
            expect(dialog.getByRole('link', { name: 'Gastronomía' })).toBeInTheDocument();
            expect(dialog.getByText('Publicar')).toBeInTheDocument();
            expect(dialog.getByTestId('language-switcher')).toBeInTheDocument();
            expect(dialog.getByTestId('theme-control')).toBeInTheDocument();
            expect(dialog.queryByRole('link', { name: /Ir a mi cuenta/ })).toBeNull();
        });

        it('has no accordion', () => {
            renderMenu();
            openMenu();

            expect(document.querySelector('details')).toBeNull();
            expect(document.querySelector('[aria-haspopup="menu"]')).toBeNull();
        });

        it('shows neither the auth buttons nor preferences while the session is unresolved', () => {
            mocks.isResolved = false;
            renderMenu();
            const dialog = within(openMenu());

            expect(dialog.queryByRole('link', { name: 'Iniciar sesión' })).toBeNull();
            expect(dialog.queryByTestId('theme-control')).toBeNull();
            expect(dialog.getByRole('link', { name: 'Alojamientos' })).toBeInTheDocument();
        });
    });

    describe('signed-in content (AC-12)', () => {
        it('starts with the account button and the pending summary', async () => {
            mocks.getPending.mockResolvedValue(pendingResponse({ total: 4 }));
            renderMenu({ user: ANA });
            await waitFor(() =>
                expect(document.querySelector('[data-main-menu-badge]')).not.toBeNull()
            );
            const dialog = within(openMenu());

            expect(dialog.getByText('Ana García')).toBeInTheDocument();
            expect(dialog.getByText('Tenés 4 cosas para atender')).toBeInTheDocument();
            const account = dialog.getByRole('link', { name: /Ir a mi cuenta/ });
            expect(account).toHaveAttribute('href', '/es/mi-cuenta/');
            expect(account).toHaveTextContent('4');
            expect(dialog.getByRole('link', { name: 'Alojamientos' })).toBeInTheDocument();
            expect(dialog.getByText('Publicar')).toBeInTheDocument();
        });

        it('has no language, theme, sign-in or sign-out', async () => {
            mocks.getPending.mockResolvedValue(pendingResponse({ total: 0 }));
            renderMenu({ user: ANA });
            await waitFor(() => expect(mocks.getPending).toHaveBeenCalled());
            const dialog = within(openMenu());

            expect(dialog.queryByTestId('language-switcher')).toBeNull();
            expect(dialog.queryByTestId('theme-control')).toBeNull();
            expect(dialog.queryByRole('link', { name: 'Iniciar sesión' })).toBeNull();
            expect(dialog.queryByText(/Cerrar sesión/)).toBeNull();
        });

        it('says «Todo al día» when nothing is pending', async () => {
            mocks.getPending.mockResolvedValue(pendingResponse({ total: 0 }));
            renderMenu({ user: ANA });
            await waitFor(() => expect(mocks.getPending).toHaveBeenCalled());

            expect(within(openMenu()).getByText('Todo al día')).toBeInTheDocument();
        });

        it('shows no summary, and no «Todo al día», while the data is loading', async () => {
            let release: (value: unknown) => void = () => {};
            mocks.getPending.mockReturnValue(new Promise((resolve) => (release = resolve)));
            renderMenu({ user: ANA });
            const dialog = within(openMenu());

            expect(dialog.getByText('Ana García')).toBeInTheDocument();
            expect(dialog.queryByText('Todo al día')).toBeNull();
            expect(document.querySelector('[data-main-menu-summary]')).toBeNull();
            // The hook shares one in-flight request across tests: let it settle.
            release(pendingResponse({ total: 0 }));
            await waitFor(() =>
                expect(document.querySelector('[data-main-menu-summary]')).not.toBeNull()
            );
        });

        it('shows no summary, and no «Todo al día», when the request failed', async () => {
            mocks.getPending.mockResolvedValue({
                ok: false,
                error: { status: 500, message: 'boom' }
            });
            renderMenu({ user: ANA });
            await waitFor(() => expect(mocks.getPending).toHaveBeenCalled());
            const dialog = within(openMenu());

            expect(dialog.queryByText('Todo al día')).toBeNull();
            expect(document.querySelector('[data-main-menu-summary]')).toBeNull();
        });

        it('says «Todo al día», not an alarm, for partial with total 0', async () => {
            mocks.getPending.mockResolvedValue(pendingResponse({ total: 0, partial: true }));
            renderMenu({ user: ANA });
            await waitFor(() => expect(mocks.getPending).toHaveBeenCalled());
            const dialog = within(openMenu());

            expect(dialog.getByText('Todo al día')).toBeInTheDocument();
            expect(dialog.queryByRole('alert')).toBeNull();
        });
    });

    describe('session and cache', () => {
        it('drops to the anonymous menu and clears the caches on a 401', async () => {
            // An expired snapshot: ignored by the read, so the API is asked, and
            // the 401 must still remove it.
            sessionStorage.setItem(
                PENDING_ITEMS_CACHE_KEY,
                JSON.stringify({ total: 2, items: [], partial: false, cachedAt: 0 })
            );
            mocks.getPending.mockResolvedValue({
                ok: false,
                error: { status: 401, message: 'Unauthorized' }
            });
            renderMenu({ user: ANA });

            await waitFor(() => expect(mocks.clearAuthMe).toHaveBeenCalled());
            const dialog = within(openMenu());
            expect(dialog.getByRole('link', { name: 'Iniciar sesión' })).toBeInTheDocument();
            expect(dialog.queryByRole('link', { name: /Ir a mi cuenta/ })).toBeNull();
            expect(sessionStorage.getItem(PENDING_ITEMS_CACHE_KEY)).toBeNull();
        });

        it('keeps the badge off on a non-401 failure', async () => {
            mocks.getPending.mockResolvedValue({
                ok: false,
                error: { status: 500, message: 'boom' }
            });
            renderMenu({ user: ANA });

            await waitFor(() => expect(mocks.getPending).toHaveBeenCalled());
            expect(document.querySelector('[data-main-menu-badge]')).toBeNull();
            expect(
                within(openMenu()).getByRole('link', { name: /Ir a mi cuenta/ })
            ).toBeInTheDocument();
        });

        it('reads a fresh snapshot instead of calling the API', async () => {
            writeCachedPendingItems({ response: pendingResponse({ total: 3 }).data });
            renderMenu({ user: ANA });

            await waitFor(() =>
                expect(document.querySelector('[data-main-menu-badge]')).toHaveTextContent('3')
            );
            expect(mocks.getPending).not.toHaveBeenCalled();
        });

        it('drops the snapshot when the visitor lands on an item page, then refetches', async () => {
            writeCachedPendingItems({ response: pendingResponse({ total: 3 }).data });
            window.history.replaceState({}, '', '/es/mi-cuenta/consultas-propietario/');
            mocks.getPending.mockResolvedValue(pendingResponse({ total: 0 }));
            renderMenu({ user: ANA });

            await waitFor(() => expect(mocks.getPending).toHaveBeenCalledTimes(1));
            expect(document.querySelector('[data-main-menu-badge]')).toBeNull();
        });

        it('never calls the API for a guest', () => {
            renderMenu();
            openMenu();

            expect(mocks.getPending).not.toHaveBeenCalled();
        });
    });

    describe('desktop breakpoint', () => {
        function stubMedia() {
            const listeners = new Set<(event: MediaQueryListEvent) => void>();
            const queries: string[] = [];
            vi.spyOn(window, 'matchMedia').mockImplementation(
                (query: string) =>
                    ({
                        matches: false,
                        media: query,
                        addEventListener: (_: string, fn: (event: MediaQueryListEvent) => void) => {
                            queries.push(query);
                            listeners.add(fn);
                        },
                        removeEventListener: (
                            _: string,
                            fn: (event: MediaQueryListEvent) => void
                        ) => listeners.delete(fn)
                    }) as unknown as MediaQueryList
            );
            return { listeners, queries };
        }

        it('closes the open drawer when the viewport reaches the desktop query', async () => {
            const { listeners, queries } = stubMedia();
            renderMenu();
            openMenu();
            expect(queries).toContain('(min-width: 1025px)');

            act(() => {
                for (const fn of listeners) fn({ matches: true } as MediaQueryListEvent);
            });

            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        });

        it('honours a custom query and removes the listener when closed', async () => {
            const { listeners, queries } = stubMedia();
            mocks.user = null;
            render(
                <MainMenu
                    locale="es"
                    navItems={NAV_ITEMS}
                    currentPath="/es/"
                    initialUser={null}
                    desktopQuery="(min-width: 80rem)"
                />
            );
            openMenu();
            expect(queries).toContain('(min-width: 80rem)');
            expect(listeners.size).toBe(1);

            fireEvent.keyDown(document, { key: 'Escape' });

            await waitFor(() => expect(listeners.size).toBe(0));
        });
    });

    describe('dialog behaviour', () => {
        it('closes on Escape and returns focus to the trigger', async () => {
            renderMenu();
            openMenu();

            fireEvent.keyDown(document, { key: 'Escape' });

            await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
            expect(document.activeElement).toBe(trigger());
        });

        it('marks the document while open for the dock and the FAB', async () => {
            renderMenu();
            openMenu();
            expect(document.documentElement).toHaveAttribute('data-mobile-menu-open');

            fireEvent.keyDown(document, { key: 'Escape' });

            await waitFor(() =>
                expect(document.documentElement).not.toHaveAttribute('data-mobile-menu-open')
            );
        });
    });

    describe('visual review (HOS-2756)', () => {
        it('paints the «Ir a mi cuenta» icon in the button text colour, not the duotone brand blue', async () => {
            mocks.getPending.mockResolvedValue(pendingResponse({ total: 0 }));
            renderMenu({ user: ANA });
            const dialog = within(openMenu());

            const account = dialog.getByRole('link', { name: /Ir a mi cuenta/ });
            const icon = account.querySelector('svg');

            expect(icon).not.toBeNull();
            expect(icon).toHaveAttribute('fill', 'currentColor');
        });

        it('ends the scroll area with a sentinel and a fade that starts hidden', () => {
            renderMenu();
            const dialog = openMenu();

            const sentinel = dialog.querySelector('[data-main-menu-end]');
            const fade = dialog.querySelector('[data-main-menu-fade]');

            expect(sentinel).not.toBeNull();
            expect(fade).not.toBeNull();
            expect(fade).toHaveAttribute('aria-hidden', 'true');
            // No observation yet: the fade never promises content that may not exist.
            expect(fade).not.toHaveAttribute('data-visible');
            // The fade comes after the sentinel, so it overlays the last rows.
            expect(
                sentinel?.compareDocumentPosition(fade as Node) & Node.DOCUMENT_POSITION_FOLLOWING
            ).toBeTruthy();
        });
    });
});
