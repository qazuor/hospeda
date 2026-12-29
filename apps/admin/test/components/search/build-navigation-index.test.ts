/**
 * F6.4a (HOS-4208, AC-F6-4.1 and AC-F6-4.2): the navigation index the search
 * palette offers.
 *
 * Proved against the real validated IA config: an entry answers to its old or
 * alternative name (`aliases` — «leads», «grants», «ISR»), the comparison
 * ignores accents and case, and an entry the user has no permission for is
 * not listed (checked with the ADMIN and SUPER_ADMIN bundles of the seed).
 */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildNavigationIndex,
    matchesQuery,
    type NavigationIndexEntry,
    normalizeSearchText
} from '@/components/search/build-navigation-index';
import { expandPermissions } from '@/config/ia/permission-bundles';
import { validatedConfig } from '@/config/ia/validate';

/** SUPER_ADMIN holds every permission (source: rolePermissions.seed.ts). */
const SUPER_ADMIN_PERMISSIONS: readonly PermissionEnum[] = Object.values(PermissionEnum);

/**
 * A real subset of the ADMIN bundle (source: rolePermissions.seed.ts): it
 * holds the panel gate, the catalog and events views, the billing inspection
 * gates.
 */
const ADMIN_PERMISSIONS: readonly PermissionEnum[] = expandPermissions({
    expressions: [
        'ACCESS_PANEL_ADMIN',
        'EVENT_VIEW_ALL',
        'EVENT_LOCATION_VIEW',
        'DESTINATION_VIEW_ALL',
        'DESTINATION_CREATE',
        'USER_READ_ALL',
        'POST_VIEW_ALL',
        'CONVERSATION_VIEW_ALL',
        'REVALIDATION_TRIGGER',
        'REVALIDATION_CONFIG_VIEW',
        'TAG_SYSTEM_VIEW',
        'TAG_INTERNAL_VIEW',
        'BILLING_SUBSCRIPTION_INSPECT',
        'BILLING_SETTINGS_VIEW'
    ]
});

const findScreen = (screens: readonly NavigationIndexEntry[], id: string): NavigationIndexEntry => {
    const entry = screens.find((screen) => screen.id === id);
    if (!entry) throw new Error(`screen '${id}' is not in the index`);
    return entry;
};

describe('build-navigation-index (HOS-4208)', () => {
    it('walks the sections and their sidebars, with the section as a screen', () => {
        const index = buildNavigationIndex({
            config: validatedConfig,
            userPermissions: SUPER_ADMIN_PERMISSIONS
        });
        expect(index.screens.length).toBeGreaterThan(20);
        expect(index.actions.length).toBeGreaterThan(5);
        const catalogo = findScreen(index.screens, 'section:catalogo');
        expect(catalogo.kind).toBe('screen');
        expect(catalogo.route).toBe(validatedConfig.sections['catalogo']?.defaultRoute);
    });

    it.each([
        ['isr', 'revalidation', 'ISR'],
        ['grants', 'permanent-grants', 'Grants permanentes'],
        ['leads', 'alliance-leads', 'Leads de aliados'],
        ['locaciones', 'locaciones', 'Locaciones']
    ])('the old name «%s» finds the screen by its alias', (query, id, alias) => {
        const index = buildNavigationIndex({
            config: validatedConfig,
            userPermissions: SUPER_ADMIN_PERMISSIONS
        });
        const entry = findScreen(index.screens, id);
        expect(entry.aliases).toContain(alias);
        expect(matchesQuery(entry, normalizeSearchText(query))).toBe(true);
    });

    it('compares without accents or case', () => {
        const index = buildNavigationIndex({
            config: validatedConfig,
            userPermissions: SUPER_ADMIN_PERMISSIONS
        });
        const aiSettings = findScreen(index.screens, 'ai-settings');
        expect(aiSettings.aliases).toContain('Configuración IA');
        expect(matchesQuery(aiSettings, normalizeSearchText('configuracion'))).toBe(true);
        expect(matchesQuery(aiSettings, normalizeSearchText('CONFIGURACIÓN IA'))).toBe(true);
        expect(normalizeSearchText('Árbol Eléctrico')).toBe('arbol electrico');
    });

    it('a screen without permission is not listed, with either bundle (F6.4a)', () => {
        const debugGate = validatedConfig.sidebars['analisisSidebar'].items.find(
            (item) => item.id === 'debug'
        );
        if (debugGate?.type !== 'link') throw new Error('debug link missing');
        const superIndex = buildNavigationIndex({
            config: validatedConfig,
            userPermissions: SUPER_ADMIN_PERMISSIONS
        });
        expect(superIndex.screens.some((screen) => screen.id === 'debug')).toBe(true);
        const adminIndex = buildNavigationIndex({
            config: validatedConfig,
            userPermissions: ADMIN_PERMISSIONS
        });
        expect(ADMIN_PERMISSIONS.includes(PermissionEnum.DEBUG_TOOLS_ACCESS)).toBe(false);
        expect(adminIndex.screens.some((screen) => screen.id === 'debug')).toBe(false);
    });

    it('a group child without permission is not listed either (ADMIN bundle)', () => {
        const index = buildNavigationIndex({
            config: validatedConfig,
            userPermissions: ADMIN_PERMISSIONS
        });
        // critical-settings is SUPER_ADMIN-only (SYSTEM_MAINTENANCE_MODE).
        expect(index.screens.some((screen) => screen.id === 'critical-settings')).toBe(false);
        // ADMIN holds EVENT_VIEW_ALL: the events list is offered.
        expect(index.screens.some((screen) => screen.id === 'eventos-list')).toBe(true);
    });

    it('a section opens its first permitted link (H1)', () => {
        const landing = (userPermissions: readonly PermissionEnum[]) =>
            findScreen(
                buildNavigationIndex({ config: validatedConfig, userPermissions }).screens,
                'section:clientes'
            ).route;
        // Without USER_READ_ALL the section cannot offer its landing list.
        expect(landing([PermissionEnum.PARTNER_MANAGE])).toBe('/partners');
        expect(landing(SUPER_ADMIN_PERMISSIONS)).toBe('/access/users');
    });

    it('a section without any permitted link is not listed (H1)', () => {
        const index = buildNavigationIndex({
            config: validatedConfig,
            userPermissions: ADMIN_PERMISSIONS
        });
        // The ADMIN subset holds no ANALYTICS_VIEW: «Análisis» has no link it
        // may open, so the palette does not list the section either.
        expect(ADMIN_PERMISSIONS.includes(PermissionEnum.ANALYTICS_VIEW)).toBe(false);
        expect(index.screens.some((screen) => screen.id === 'section:analisis')).toBe(false);
    });

    it('with zero permissions the palette offers nothing (H1)', () => {
        const empty = buildNavigationIndex({ config: validatedConfig, userPermissions: [] });
        expect(empty.screens).toHaveLength(0);
        expect(empty.actions).toHaveLength(0);
    });

    it('an action without permission is not offered, with either bundle (AC-F6-4.2)', () => {
        const superIndex = buildNavigationIndex({
            config: validatedConfig,
            userPermissions: SUPER_ADMIN_PERMISSIONS
        });
        const promoAction = superIndex.actions.find((action) => action.id === 'newPromoCode');
        expect(promoAction).toBeDefined();
        expect(promoAction?.label).toBe('Códigos promocionales');
        const adminIndex = buildNavigationIndex({
            config: validatedConfig,
            userPermissions: ADMIN_PERMISSIONS
        });
        expect(adminIndex.actions.some((action) => action.id === 'newPromoCode')).toBe(false);
        // ADMIN holds DESTINATION_CREATE: the create-destination action is offered.
        const destinationAction = adminIndex.actions.find(
            (action) => action.id === 'newDestination'
        );
        expect(destinationAction?.route).toBe('/catalogo/destinos/new');
    });
});
