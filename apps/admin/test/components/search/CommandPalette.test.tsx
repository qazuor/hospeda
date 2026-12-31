/**
 * F6.4a (HOS-4208, AC-F6-4.1 and AC-F6-4.2): the search palette component.
 *
 * Ctrl+K opens it, a query filters (by name, section or alias, without
 * accents), Enter navigates to the chosen entry and closes the palette, an
 * action is only offered with the permission, and outside a Mac the shortcut
 * reads «Ctrl K» while the icon shows below `lg`. Permissions come from
 * `useUserPermissions`, mocked here with the ADMIN and SUPER_ADMIN bundles.
 */

import { PermissionEnum } from '@repo/schemas';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { commandPaletteStore } from '@/components/search/command-palette-store';
import { renderWithProviders as render } from '../../helpers/render-with-providers';

const navigateMock = vi.hoisted(() => vi.fn());
const permissionsHolder = vi.hoisted(() => ({ current: [] as readonly PermissionEnum[] }));

vi.mock('@tanstack/react-router', () => ({
    useRouter: () => ({ navigate: navigateMock })
}));

vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => permissionsHolder.current
}));

// The global setup returns keys; the palette interpolates its texts, so this
// file renders the real Spanish strings instead.
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string, params?: Record<string, unknown>): string => {
            const texts: Record<string, string> = {
                'admin-nav.search.open': 'Buscar',
                'admin-nav.search.placeholder': 'Buscá una pantalla, una persona o una ficha',
                'admin-nav.search.screens': 'Pantallas',
                'admin-nav.search.actions': 'Acciones',
                'admin-nav.search.noResults': 'No encontramos nada con «{{text}}»',
                'admin-nav.search.shortcutMac': '⌘K',
                'admin-nav.search.shortcutOther': 'Ctrl K'
            };
            const raw = texts[key] ?? key;
            if (!params) return raw;
            return Object.entries(params).reduce(
                (acc, [name, value]) => acc.replaceAll(`{{${name}}}`, String(value)),
                raw
            );
        },
        tPlural: (key: string) => key,
        locale: 'es'
    })
}));

import { CommandPalette } from '@/components/search/CommandPalette';
import { expandPermissions } from '@/config/ia/permission-bundles';

const ADMIN_PERMISSIONS: readonly PermissionEnum[] = expandPermissions({
    expressions: [
        'ACCESS_PANEL_ADMIN',
        'EVENT_VIEW_ALL',
        'DESTINATION_VIEW_ALL',
        'DESTINATION_CREATE',
        'REVALIDATION_TRIGGER',
        'REVALIDATION_CONFIG_VIEW',
        'USER_READ_ALL',
        'POST_VIEW_ALL'
    ]
});

const SUPER_ADMIN_PERMISSIONS: readonly PermissionEnum[] = Object.values(PermissionEnum);

const openWithShortcut = (): void => {
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true, metaKey: false });
};

describe('CommandPalette (HOS-4208)', () => {
    beforeEach(() => {
        permissionsHolder.current = ADMIN_PERMISSIONS;
        navigateMock.mockReset();
        commandPaletteStore.close();
    });

    it('opens with Ctrl+K and closes with Escape', async () => {
        render(<CommandPalette />);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        openWithShortcut();
        expect(await screen.findByRole('dialog')).toBeInTheDocument();
        await userEvent.keyboard('{Escape}');
        await waitFor(() => {
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });
    });

    it('forgets the search text when it closes (M4)', async () => {
        render(<CommandPalette />);
        openWithShortcut();
        const input = await screen.findByPlaceholderText(
            'Buscá una pantalla, una persona o una ficha'
        );
        await userEvent.type(input, 'ISR');
        expect(input).toHaveValue('ISR');
        await userEvent.keyboard('{Escape}');
        await waitFor(() => {
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        });
        // Reopening starts from a clean box, not from the old text.
        openWithShortcut();
        const reopened = await screen.findByPlaceholderText(
            'Buscá una pantalla, una persona o una ficha'
        );
        expect(reopened).toHaveValue('');
    });

    it('the trigger button opens the palette and shows the shortcut of the platform', async () => {
        const view = render(<CommandPalette />);
        const trigger = screen.getByRole('button', { name: 'Buscar' });
        // Below `lg` the icon alone is the button; the shortcut sits beside the text.
        expect(trigger.querySelector('[data-testid="icon-SearchIcon"]')).not.toBeNull();
        expect(screen.getByText('Ctrl K')).toBeInTheDocument();
        fireEvent.click(trigger);
        expect(await screen.findByRole('dialog')).toBeInTheDocument();
        view.unmount();

        vi.stubGlobal('navigator', { ...navigator, userAgent: 'Macintosh; Intel Mac OS X' });
        try {
            render(<CommandPalette />);
            expect(screen.getByText('⌘K')).toBeInTheDocument();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('finds a screen by its old name without accents and navigates with Enter (AC-F6-4.1)', async () => {
        render(<CommandPalette />);
        openWithShortcut();
        const input = await screen.findByPlaceholderText(
            'Buscá una pantalla, una persona o una ficha'
        );
        await userEvent.type(input, 'ISR');
        const item = await screen.findByText('Caché');
        expect(item).toBeInTheDocument();
        await userEvent.keyboard('{Enter}');
        await waitFor(() => {
            expect(navigateMock).toHaveBeenCalledWith({
                to: '/plataforma/cache'
            });
        });
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('shows the empty message when nothing matches', async () => {
        render(<CommandPalette />);
        openWithShortcut();
        const input = await screen.findByPlaceholderText(
            'Buscá una pantalla, una persona o una ficha'
        );
        await userEvent.type(input, 'zzz-nada');
        expect(await screen.findByText(/No encontramos nada/)).toBeInTheDocument();
        expect(screen.queryByText('admin-nav.search.screens')).not.toBeInTheDocument();
    });

    it('offers an action only with the permission (AC-F6-4.2)', async () => {
        const view = render(<CommandPalette />);
        openWithShortcut();
        const input = await screen.findByPlaceholderText(
            'Buscá una pantalla, una persona o una ficha'
        );
        await userEvent.type(input, 'crear destino');
        const entry = await screen.findByText('Nuevo destino');
        expect(entry).toBeInTheDocument();
        // Selecting it navigates to the create page.
        await userEvent.keyboard('{Enter}');
        await waitFor(() => {
            expect(navigateMock).toHaveBeenCalledWith({ to: '/catalogo/destinos/new' });
        });
        view.unmount();

        // A user who cannot create destinations sees neither the screen nor the action.
        const withoutCreate = ADMIN_PERMISSIONS.filter(
            (permission) => permission !== PermissionEnum.DESTINATION_CREATE
        );
        permissionsHolder.current = withoutCreate;
        render(<CommandPalette />);
        openWithShortcut();
        const secondInput = await screen.findByPlaceholderText(
            'Buscá una pantalla, una persona o una ficha'
        );
        await userEvent.type(secondInput, 'crear destino');
        await screen.findByText(/No encontramos nada/);
        expect(screen.queryByText('Nuevo destino')).not.toBeInTheDocument();
    });

    it('the SUPER_ADMIN bundle also lists the screens ADMIN cannot see', async () => {
        permissionsHolder.current = SUPER_ADMIN_PERMISSIONS;
        render(<CommandPalette />);
        openWithShortcut();
        const input = await screen.findByPlaceholderText(
            'Buscá una pantalla, una persona o una ficha'
        );
        await userEvent.type(input, 'debug');
        expect(await screen.findByText('Diagnóstico')).toBeInTheDocument();
    });
});
