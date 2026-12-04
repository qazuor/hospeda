/**
 * @file account-nav-tabs.test.ts
 * @description HOS-2756 AC-16, AC-17, AC-19: the bottom-bar tabs per persona and
 * the totality of the section-to-tab map.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { PARTNER_NAV_GROUP } from '../../src/config/account-zones';
import { ACCOUNT_DISCOVERY_DOORS } from '../../src/config/discovery-doors';
import { ACCOUNT_NAV_GROUPS, PROVIDER_NAV_GROUP } from '../../src/config/navigation';
import { buildAccountNavModel, getActiveSectionKey } from '../../src/lib/account-nav-model';
import {
    ACCOUNT_TAB_FOR_SECTION,
    buildAccountTabs,
    isActiveTabRoot,
    resolveActiveTab
} from '../../src/lib/account-nav-tabs';
import {
    OWNER_LIST_VERTICALS,
    ownerListSectionKey
} from '../../src/lib/listing/owner-list-vertical';

const P = PermissionEnum;

/** Builds the tabs the way `AccountLayout` does: model groups + permissions + ownership. */
function tabsFor({
    permissions = [],
    ownsPartner = false,
    ownsHostTradeListing = false
}: {
    permissions?: readonly string[];
    ownsPartner?: boolean;
    ownsHostTradeListing?: boolean;
}) {
    const model = buildAccountNavModel({
        roles: null,
        permissions,
        ownsHostTradeListing,
        ownsPartner,
        mcpEnabled: false,
        activeSection: 'mi-cuenta'
    });
    return buildAccountTabs({ groups: model.groups, permissions, ownsPartner });
}
const ids = (tabs: ReturnType<typeof tabsFor>) => tabs.map((tab) => tab.id);
const businessLabel = (tabs: ReturnType<typeof tabsFor>) =>
    tabs.find((tab) => tab.id === 'business')?.labelKey;

describe('buildAccountTabs per persona', () => {
    it('AC-16: a pure tourist gets exactly Inicio, Mis viajes and Mi perfil', () => {
        const tabs = tabsFor({});
        expect(ids(tabs)).toEqual(['home', 'trips', 'profile']);
        expect(tabs.map((tab) => tab.labelKey)).toEqual([
            'account.tabs.home',
            'account.tabs.trips',
            'account.tabs.profile'
        ]);
    });

    it('AC-17: a host gets the four tabs with «Mis negocios» second', () => {
        const tabs = tabsFor({ permissions: [P.ACCOMMODATION_CREATE] });
        expect(ids(tabs)).toEqual(['home', 'business', 'trips', 'profile']);
        expect(businessLabel(tabs)).toBe('account.tabs.business');
        expect(tabs.find((tab) => tab.id === 'business')?.path).toBe('mi-cuenta/negocios');
    });

    it('a host with a venue keeps four tabs and «Mis negocios»', () => {
        const tabs = tabsFor({ permissions: [P.ACCOMMODATION_CREATE, P.VENUE_EDIT_OWN] });
        expect(ids(tabs)).toEqual(['home', 'business', 'trips', 'profile']);
        expect(businessLabel(tabs)).toBe('account.tabs.business');
    });

    it('AC-17: an editor-only account reads «Mi contenido»', () => {
        const tabs = tabsFor({ permissions: [P.POST_CREATE, P.EVENT_CREATE] });
        expect(ids(tabs)).toEqual(['home', 'business', 'trips', 'profile']);
        expect(businessLabel(tabs)).toBe('account.tabs.content');
    });

    it('AC-17: a super admin without listings reads «Mis negocios»', () => {
        const tabs = tabsFor({ permissions: [P.ACCESS_PANEL_ADMIN] });
        expect(businessLabel(tabs)).toBe('account.tabs.business');
    });

    it('an editor who also holds the admin panel reads «Mis negocios», not «Mi contenido»', () => {
        const tabs = tabsFor({ permissions: [P.POST_CREATE, P.ACCESS_PANEL_ADMIN] });
        expect(businessLabel(tabs)).toBe('account.tabs.business');
    });

    it('a multi-vertical account with editorial reads «Mis negocios»', () => {
        const tabs = tabsFor({
            permissions: [P.ACCOMMODATION_CREATE, P.EXPERIENCE_EDIT_OWN, P.POST_CREATE]
        });
        expect(businessLabel(tabs)).toBe('account.tabs.business');
    });

    it('a partner owner gets the business tab from ownership, not a permission', () => {
        expect(ids(tabsFor({ ownsPartner: true }))).toContain('business');
    });

    it('a provider owner gets the business tab', () => {
        expect(ids(tabsFor({ ownsHostTradeListing: true }))).toContain('business');
    });

    it('never changes the other three buttons by persona', () => {
        const strip = (tabs: ReturnType<typeof tabsFor>) =>
            tabs.filter((tab) => tab.id !== 'business').map((tab) => [tab.id, tab.path]);
        expect(strip(tabsFor({}))).toEqual(
            strip(tabsFor({ permissions: [P.ACCOMMODATION_CREATE] }))
        );
    });
});

/** Every `activeSection="literal"` an account page passes. */
function pageSectionKeys(): readonly string[] {
    const root = join(__dirname, '../../src/pages/[lang]/mi-cuenta');
    const found = new Set<string>();
    const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) walk(path);
            else if (entry.name.endsWith('.astro')) {
                for (const match of readFileSync(path, 'utf8').matchAll(
                    /activeSection="([^"]+)"/g
                )) {
                    if (match[1]) found.add(match[1]);
                }
            }
        }
    };
    walk(root);
    return [...found];
}

describe('ACCOUNT_TAB_FOR_SECTION', () => {
    const navKeys = [...ACCOUNT_NAV_GROUPS, PROVIDER_NAV_GROUP, PARTNER_NAV_GROUP].flatMap(
        (group) => group.items.map((item) => getActiveSectionKey({ href: item.href }))
    );
    const doorKeys = ACCOUNT_DISCOVERY_DOORS.map((door) =>
        getActiveSectionKey({ href: door.href })
    );
    const listKeys = OWNER_LIST_VERTICALS.map((vertical) => ownerListSectionKey({ vertical }));
    /** The owner dashboards derive their key from their path (OwnerDashboardPage). */
    const dashboardKeys = ['tablero-locales', 'tablero-experiencias'];
    const everyKey = [
        ...new Set([
            'mi-cuenta',
            'viajes',
            'perfil',
            'negocios',
            ...navKeys,
            ...doorKeys,
            ...listKeys,
            ...dashboardKeys,
            ...pageSectionKeys()
        ])
    ];

    it('AC-19: maps every section key of the nav config, the doors, the lists and the pages', () => {
        // Non-vacuous: the sweep found a real number of keys.
        expect(everyKey.length).toBeGreaterThan(30);
        expect(pageSectionKeys().length).toBeGreaterThan(20);
        const unmapped = everyKey.filter((key) => ACCOUNT_TAB_FOR_SECTION[key] === undefined);
        expect(unmapped).toEqual([]);
    });

    it('maps each key to exactly one valid tab', () => {
        const valid = new Set(['home', 'business', 'trips', 'profile']);
        for (const [key, tab] of Object.entries(ACCOUNT_TAB_FOR_SECTION)) {
            expect(valid.has(tab), `${key} -> ${tab}`).toBe(true);
        }
    });

    it.each([
        ['owner-messages', 'business'],
        ['propiedades', 'business'],
        ['comercio-venue', 'business'],
        ['favoritos', 'trips'],
        ['messages', 'trips'],
        ['suscripcion', 'profile'],
        ['mi-cuenta', 'home'],
        ['viajes', 'trips'],
        ['perfil', 'profile']
    ] as const)('AC-18: %s keeps the %s tab highlighted', (section, tab) => {
        expect(resolveActiveTab({ activeSection: section })).toBe(tab);
    });

    it('falls back to Inicio for an unknown key', () => {
        expect(resolveActiveTab({ activeSection: 'does-not-exist' })).toBe('home');
    });
});

describe('isActiveTabRoot', () => {
    it.each([
        'mi-cuenta',
        'negocios',
        'viajes',
        'perfil'
    ])('%s is the root of its tab', (section) => {
        expect(isActiveTabRoot({ activeSection: section })).toBe(true);
    });

    it.each([
        'favoritos',
        'propiedades',
        'suscripcion',
        'resenas-recibidas'
    ])('%s is a deeper page of its tab', (section) => {
        expect(isActiveTabRoot({ activeSection: section })).toBe(false);
    });

    it('treats an unmapped section as Inicio, which is not its root', () => {
        expect(isActiveTabRoot({ activeSection: 'does-not-exist' })).toBe(false);
    });
});
