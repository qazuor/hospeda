/**
 * F6.13 (HOS-4241, AC-F6-6.2): the breadcrumbs read their names from the menu
 * definition.
 *
 * Proved with the module's own label resolution: a menu page shows the name
 * the menu uses (so a rename changes breadcrumbs by itself), a structural
 * section prefix that serves no page shows the section, a detail id shows the
 * entity's own name when the page provides it (and «Detalle» when it does
 * not), and a suffix page shows the translated suffix. Whether a crumb links
 * or not is `breadcrumb-routes`'s own tested concern.
 */

import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pathnameHolder = vi.hoisted(() => ({ current: '/' }));

vi.mock('@tanstack/react-router', () => ({
    useRouter: () => ({ routesByPath: {} }),
    useRouterState: () => ({
        location: { pathname: pathnameHolder.current, search: '', hash: '' }
    }),
    Link: ({ children, to, ...props }: Record<string, unknown>) => (
        <a
            href={to as string}
            {...props}
        >
            {children as React.ReactNode}
        </a>
    )
}));

// The global setup returns keys; these tests assert the Spanish crumbs, so
// this file renders the real strings.
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string): string => {
            const texts: Record<string, string> = {
                'ui.navigation.home': 'Inicio',
                'ui.navigation.detail': 'Detalle',
                'ui.accessibility.breadcrumb': 'Ruta de navegación',
                'admin-menu.accommodations.gallery': 'Galería',
                'admin-menu.accommodations.add': 'Agregar',
                'admin-tabs.contact': 'Contacto',
                'admin-tabs.events': 'Eventos',
                'admin-pages.me.changePassword.title': 'Cambiar Contraseña'
            };
            return texts[key] ?? key;
        },
        tPlural: (key: string) => key,
        locale: 'es'
    })
}));

import { Breadcrumbs } from '@/components/layout/Breadcrumbs';

const UUID = '123e4567-e89b-12d3-a456-426614174000';

describe('Breadcrumbs read the menu names (HOS-4241)', () => {
    beforeEach(() => {
        pathnameHolder.current = '/';
    });

    it('a menu page shows the name the menu uses, and its section prefix the section', () => {
        pathnameHolder.current = '/clientes/codigos-promocionales';
        render(<Breadcrumbs />);
        expect(screen.getByText('Inicio')).toBeInTheDocument();
        // `/clientes` serves no page: it reads as the section of the screen.
        expect(screen.getAllByText('Clientes y cobros').length).toBeGreaterThan(0);
        expect(screen.getByText('Códigos promocionales')).toBeInTheDocument();
    });

    it('a sidebar link reads as its own name even where the section lands on it (H2)', () => {
        pathnameHolder.current = '/clientes/usuarios';
        render(<Breadcrumbs />);
        expect(screen.getByText('Inicio')).toBeInTheDocument();
        // `/clientes` serves no page: the section of the current screen.
        expect(screen.getByText('Clientes y cobros')).toBeInTheDocument();
        // The menu link wins for its own route: the menu says «Usuarios», so the crumb does too — not the section's name again.
        expect(screen.getByText('Usuarios')).toBeInTheDocument();
        expect(screen.getAllByText('Clientes y cobros')).toHaveLength(1);
    });

    it('a first segment shared by several sections reads as the section of the screen (H2)', () => {
        pathnameHolder.current = '/platform/location-duplicates';
        render(<Breadcrumbs />);
        expect(screen.getByText('Inicio')).toBeInTheDocument();
        // `/platform` also hosts links of «Clientes y cobros»: it follows the screen.
        expect(screen.getByText('Pendientes')).toBeInTheDocument();
        expect(screen.queryByText('Clientes y cobros')).not.toBeInTheDocument();
    });

    it('the logs page reads its section and link names at the new address (HOS-4234)', () => {
        pathnameHolder.current = '/plataforma/logs';
        render(<Breadcrumbs />);
        expect(screen.getByText('Plataforma')).toBeInTheDocument();
        expect(screen.getByText('Logs')).toBeInTheDocument();
    });

    it('the SEO page reads its section and link names at the new address (H2)', () => {
        pathnameHolder.current = '/plataforma/seo';
        render(<Breadcrumbs />);
        expect(screen.getByText('Plataforma')).toBeInTheDocument();
        expect(screen.queryByText('Catálogo')).not.toBeInTheDocument();
        expect(screen.queryByText('Configuración')).not.toBeInTheDocument();
        expect(screen.getByText('SEO')).toBeInTheDocument();
    });

    it('a detail id shows the generic detail label without entity context', () => {
        pathnameHolder.current = '/clientes/usuarios/00000000-0000-4000-8000-000000000001';
        render(<Breadcrumbs />);
        // `/clientes` reads as the section; `/clientes/usuarios` as the menu link.
        expect(screen.getAllByText('Clientes y cobros')).toHaveLength(1);
        expect(screen.getByText('Usuarios')).toBeInTheDocument();
        expect(screen.getByText('Detalle')).toBeInTheDocument();
    });

    it('the entity name replaces the id when the page hands it over', () => {
        pathnameHolder.current = `/clientes/usuarios/${UUID}`;
        render(<Breadcrumbs entityContext={{ name: 'Juan Pérez', type: 'user' }} />);
        expect(screen.getByText('Juan Pérez')).toBeInTheDocument();
        expect(screen.queryByText('Detalle')).not.toBeInTheDocument();
    });

    it('a suffix page shows the translated suffix, and the id the detail label', () => {
        pathnameHolder.current = `/accommodations/${UUID}/gallery`;
        render(<Breadcrumbs />);
        // `/accommodations` is a sidebar link's own route: the menu name wins
        // over the section that lands there.
        expect(screen.getByText('Alojamientos')).toBeInTheDocument();
        expect(screen.getByText('Detalle')).toBeInTheDocument();
        expect(screen.getByText('Galería')).toBeInTheDocument();
    });

    it('no real screen falls back to the raw segment', () => {
        const cases: readonly string[] = [
            '/cuenta/seguridad/cambiar-clave',
            '/ia/gasto-whatsapp',
            '/contenido/organizadores/00000000-0000-4000-8000-000000000001/contact',
            '/clientes/conciliacion/00000000-0000-4000-8000-000000000001/events'
        ];
        for (const pathname of cases) {
            pathnameHolder.current = pathname;
            const { unmount } = render(<Breadcrumbs />);
            const raw = pathname.split('/').filter(Boolean).pop() ?? '';
            const capitalized = raw.charAt(0).toUpperCase() + raw.slice(1);
            // Every one of these resolves through the menu index, an entity id
            // or the suffix dictionary — never through the raw fallback.
            expect(screen.queryAllByText(capitalized), pathname).toHaveLength(0);
            unmount();
        }
    });
});
