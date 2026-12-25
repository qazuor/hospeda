/**
 * @file hub-pages.test.ts
 * @description HOS-2756 AC-23 and AC-24: the rows of the «Mis viajes» and
 * «Mi perfil» hubs come from the nav model, with its permission gating.
 */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_NAV_GROUPS } from '../../../src/config/navigation';
import { buildProfileHubSections, buildTripsHubRows } from '../../../src/lib/account/hub-pages';
import { buildAccountNavModel } from '../../../src/lib/account-nav-model';

const P = PermissionEnum;

function modelFor({
    permissions = [],
    mcpEnabled = false,
    canOpenAddonStore = false
}: {
    permissions?: readonly string[];
    mcpEnabled?: boolean;
    canOpenAddonStore?: boolean;
}) {
    return buildAccountNavModel({
        roles: null,
        permissions,
        ownsHostTradeListing: false,
        mcpEnabled,
        canOpenAddonStore,
        activeSection: 'perfil'
    });
}

describe('buildTripsHubRows', () => {
    it('AC-24: lists exactly the turista group items the actor may see', () => {
        const model = modelFor({});
        const expected = ACCOUNT_NAV_GROUPS.find((group) => group.id === 'turista')?.items.map(
            (item) => item.id
        );
        const rows = buildTripsHubRows({ navModel: model });
        expect(expected?.length).toBeGreaterThanOrEqual(7);
        expect(rows.map((row) => row.id)).toEqual(expected);
    });

    it('AC-24: the rows carry the nav hrefs, labels and icons, not a hardcoded copy', () => {
        const rows = buildTripsHubRows({ navModel: modelFor({}) });
        const favorites = rows.find((row) => row.id === 'favorites');
        expect(favorites?.path).toBe('mi-cuenta/favoritos');
        expect(favorites?.labelKey).toBe('account.nav.favorites');
        expect(favorites?.icon).toBeDefined();
    });

    it('AC-24: follows the model when a turista entry is gated away', () => {
        const model = modelFor({});
        const trimmed = {
            ...model,
            groups: model.groups.map((entry) =>
                entry.group.id === 'turista'
                    ? { ...entry, items: entry.items.filter(({ item }) => item.id !== 'alerts') }
                    : entry
            )
        };
        const rows = buildTripsHubRows({ navModel: trimmed });
        expect(rows.map((row) => row.id)).not.toContain('alerts');
        expect(rows.map((row) => row.id)).toContain('favorites');
    });
});

describe('buildProfileHubSections', () => {
    const base = {
        locale: 'es',
        permissions: [],
        adminPanelUrl: 'https://admin.example.com'
    } as const;
    const section = (sections: ReturnType<typeof buildProfileHubSections>, id: string) =>
        sections.find((entry) => entry.id === id);

    it('AC-23: lists Mis datos, Ayuda and Descubrí más for a plain account', () => {
        const sections = buildProfileHubSections({ ...base, navModel: modelFor({}) });
        expect(sections.map((entry) => entry.id)).toEqual(['data', 'help', 'discover']);
        expect(section(sections, 'data')?.titleKey).toBe('account.pages.profile.dataTitle');
        expect(section(sections, 'data')?.rows.map((row) => row.id)).toEqual([
            'editProfile',
            'subscription',
            'preferences',
            'newsletter',
            'referrals'
        ]);
        expect(section(sections, 'help')?.rows.map((row) => row.id)).toEqual(['whatsNew', 'help']);
        expect(section(sections, 'discover')?.rows.length).toBeGreaterThan(0);
    });

    it("gives Preferencias its «Idioma, tema y avisos» subtitle and the What's New count", () => {
        const sections = buildProfileHubSections({ ...base, navModel: modelFor({}) });
        const preferences = section(sections, 'data')?.rows.find((row) => row.id === 'preferences');
        expect(preferences?.descriptionKey).toBe('account.pages.profile.preferencesDescription');
        expect(section(sections, 'help')?.rows[0]?.trailing).toBe('whatsNew');
    });

    it('asks the plan-name island to fill the subscription subtitle, and no other row', () => {
        const sections = buildProfileHubSections({ ...base, navModel: modelFor({}) });
        const rows = section(sections, 'data')?.rows ?? [];

        expect(rows.find((row) => row.id === 'subscription')?.descriptionIsland).toBe('planName');
        expect(rows.filter((row) => row.descriptionIsland).map((row) => row.id)).toEqual([
            'subscription'
        ]);
    });

    it('adds Asistentes de IA only for a real client with MCP on, and Complementos only with billing presence', () => {
        const client = [P.ACCOMMODATION_CREATE];
        const without = buildProfileHubSections({
            ...base,
            navModel: modelFor({ permissions: client })
        });
        expect(section(without, 'data')?.rows.map((row) => row.id)).not.toContain('aiAssistants');
        expect(section(without, 'data')?.rows.map((row) => row.id)).not.toContain('addons');

        const withBoth = buildProfileHubSections({
            ...base,
            navModel: modelFor({ permissions: client, mcpEnabled: true, canOpenAddonStore: true })
        });
        expect(section(withBoth, 'data')?.rows.map((row) => row.id)).toEqual([
            'editProfile',
            'subscription',
            'preferences',
            'newsletter',
            'aiAssistants',
            'addons',
            'referrals'
        ]);
    });

    it('labels the subscription row with the normalized «Mi suscripción» key', () => {
        const sections = buildProfileHubSections({ ...base, navModel: modelFor({}) });
        const subscription = section(sections, 'data')?.rows.find(
            (row) => row.id === 'subscription'
        );
        expect(subscription?.labelKey).toBe('account.nav.subscription');
    });

    it('adds the admin panel link only with ACCESS_PANEL_ADMIN and a configured URL', () => {
        const withAdmin = buildProfileHubSections({
            ...base,
            permissions: [P.ACCESS_PANEL_ADMIN, P.ACCESS_API_ADMIN],
            navModel: modelFor({})
        });
        const admin = section(withAdmin, 'admin')?.rows[0];
        expect(admin?.label).toBe('Panel de administración');
        expect(admin?.path).toBe('https://admin.example.com');
        expect(admin?.external).toBe(true);

        const noPermission = buildProfileHubSections({ ...base, navModel: modelFor({}) });
        expect(section(noPermission, 'admin')).toBeUndefined();

        const noUrl = buildProfileHubSections({
            ...base,
            adminPanelUrl: undefined,
            permissions: [P.ACCESS_PANEL_ADMIN],
            navModel: modelFor({})
        });
        expect(section(noUrl, 'admin')).toBeUndefined();
    });

    it('never lists sign-out as a row: it is its own island', () => {
        const sections = buildProfileHubSections({ ...base, navModel: modelFor({}) });
        const allIds = sections.flatMap((entry) => entry.rows.map((row) => row.id));
        expect(allIds.some((id) => /sign.?out/i.test(id))).toBe(false);
    });
});
