/**
 * HOS-4180: the screens renamed by the final menu take their title from the menu, so the page, its
 * entry and the breadcrumb always read the same.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { menuTitle } from '@/lib/nav/menu-labels';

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

describe('titles taken from the menu', () => {
    it.each(RENAMED)('%s shows the name of %s: %s', (file, route, name) => {
        const source = readFileSync(resolve(SRC, file), 'utf8');
        const routes = [...source.matchAll(/menuTitle\(\{ route: '([^']+)' \}\)/g)].map(
            ([, used]) => used
        );
        expect(new Set(routes)).toEqual(new Set([route]));
        expect(source).not.toMatch(/titleKey=/);
        expect(menuTitle({ route })).toBe(name);
    });

    it('has no title for an address outside the menu', () => {
        expect(menuTitle({ route: '/no/existe' })).toBe('');
    });
});
