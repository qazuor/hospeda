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
    ['routes/_authed/analytics/business.tsx', '/analytics/business', 'Resumen del negocio'],
    [
        'routes/_authed/billing/reconciliation/refunds.tsx',
        '/billing/reconciliation/refunds',
        'Devoluciones'
    ],
    ['routes/_authed/billing/plan-catalog.tsx', '/billing/plan-catalog', 'Planes'],
    ['routes/_authed/billing/plan-migration.tsx', '/billing/plan-migration', 'Migración de planes'],
    ['routes/_authed/billing/settings.tsx', '/billing/settings', 'Ajustes de cobro'],
    ['routes/_authed/billing/exchange-rates.tsx', '/billing/exchange-rates', 'Cotizaciones'],
    [
        'routes/_authed/billing/permanent-grants.tsx',
        '/billing/permanent-grants',
        'Accesos permanentes'
    ],
    ['routes/_authed/billing/owner-promotions.tsx', '/billing/owner-promotions', 'Promociones'],
    [
        'routes/_authed/platform/partner-applications/index.tsx',
        '/platform/partner-applications',
        'Postulaciones'
    ],
    ['routes/_authed/content/partner-types/index.tsx', '/content/partner-types', 'Tipos de aliado'],
    [
        'routes/_authed/content/host-trade-categories/index.tsx',
        '/content/host-trade-categories',
        'Categorías de oficios'
    ],
    [
        'routes/_authed/platform/critical/announcements/index.tsx',
        '/platform/critical/announcements',
        'Avisos globales'
    ],
    ['routes/_authed/ai/settings.tsx', '/ai/settings', 'Ajustes'],
    [
        'features/alliance-leads/components/AllianceLeadInbox.tsx',
        '/platform/alliance-leads',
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
        ...found(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)
    ];
    return titles.length > 0 ? titles : found(/<h2\b[^>]*text-2xl[^>]*>([\s\S]*?)<\/h2>/g);
};

describe('titles taken from the menu', () => {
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
