/**
 * HOS-4180: the screens renamed by the final menu take their title from the menu, so the page, its
 * entry and the breadcrumb always read the same.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createActionTitle, menuTitle } from '@/lib/nav/menu-labels';

const SRC = resolve(__dirname, '../../../src');

/** File that draws the title, address of the screen, name in the menu. */
const RENAMED = [
    ['features/sentry-issues/components/SentryIssuesPanel.tsx', '/plataforma/errores', 'Errores'],
    [
        'features/billing-insights/components/BusinessSummaryScreen.tsx',
        '/clientes/resumen',
        'Resumen del negocio'
    ],
    ['routes/_authed/clientes/devoluciones.tsx', '/clientes/devoluciones', 'Devoluciones'],
    ['routes/_authed/clientes/planes.tsx', '/clientes/planes', 'Planes'],
    [
        'routes/_authed/clientes/migracion-de-planes.tsx',
        '/clientes/migracion-de-planes',
        'Migración de planes'
    ],
    [
        'routes/_authed/clientes/ajustes-de-cobro.tsx',
        '/clientes/ajustes-de-cobro',
        'Ajustes de cobro'
    ],
    ['routes/_authed/clientes/cotizaciones.tsx', '/clientes/cotizaciones', 'Cotizaciones'],
    [
        'routes/_authed/clientes/accesos-permanentes.tsx',
        '/clientes/accesos-permanentes',
        'Accesos permanentes'
    ],
    ['routes/_authed/clientes/promociones.tsx', '/clientes/promociones', 'Promociones'],
    [
        'routes/_authed/clientes/aliados/postulaciones/index.tsx',
        '/clientes/aliados/postulaciones',
        'Postulaciones'
    ],
    [
        'routes/_authed/clientes/aliados/tipos/index.tsx',
        '/clientes/aliados/tipos',
        'Tipos de aliado'
    ],
    [
        'routes/_authed/clientes/oficios/categorias/index.tsx',
        '/clientes/oficios/categorias',
        'Categorías de oficios'
    ],
    ['routes/_authed/comunicacion/avisos/index.tsx', '/comunicacion/avisos', 'Avisos globales'],
    ['routes/_authed/ia/ajustes.tsx', '/ia/ajustes', 'Ajustes'],
    [
        'features/alliance-leads/components/AllianceLeadInbox.tsx',
        '/clientes/aliados/contactos',
        'Contactos de aliados'
    ]
] as const;

/**
 * Every page title the source draws: the layout title and all the h1s. A page with neither (the
 * global announcements) titles itself with its large h2.
 */
const titlesIn = (source: string): string[] => {
    const found = (pattern: RegExp): string[] =>
        [...source.matchAll(pattern)].map(([, title = '']) =>
            title.trim().replace(/^\{([\s\S]*)\}$/, '$1')
        );
    const titles = [
        ...found(/<SidebarPageLayout\s+title=(\{.*\})>/g),
        ...found(/<ScreenShell\s+title=(\{.*\})$/gm),
        ...found(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)
    ];
    return titles.length > 0 ? titles : found(/<h2\b[^>]*text-2xl[^>]*>([\s\S]*?)<\/h2>/g);
};

describe('titles taken from the menu', () => {
    it('names the calendar screen Calendarios', () => {
        expect(menuTitle({ route: '/plataforma/calendarios' })).toBe('Calendarios');
    });
    it('names the cron run history Corridas', () => {
        expect(menuTitle({ route: '/plataforma/corridas' })).toBe('Corridas');
    });
    it.each(RENAMED)('%s shows the name of %s: %s', (file, route, name) => {
        const source = readFileSync(resolve(SRC, file), 'utf8');
        const titles = titlesIn(source);
        expect(titles.length).toBeGreaterThan(0);
        expect(new Set(titles)).toEqual(new Set([`menuTitle({ route: '${route}' })`]));
        expect(source).not.toMatch(/titleKey=/);
        expect(menuTitle({ route })).toBe(name);
    });

    it('names a creation screen after its create action', () => {
        expect(createActionTitle({ id: 'newPartner' })).toBe('Nuevo aliado');
        expect(createActionTitle({ id: 'noSuchAction' })).toBe('');
    });

    it('has no title for an address outside the menu', () => {
        expect(menuTitle({ route: '/no/existe' })).toBe('');
    });
});
