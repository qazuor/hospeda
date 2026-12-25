/**
 * Tests for the account navigation model (HOS-2413 T-017).
 */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    ACCOUNT_MENU_LABEL_KEY,
    buildAccountNavModel,
    getActiveSectionKey
} from '../../src/lib/account-nav-model';

const BASE = { ownsHostTradeListing: false, mcpEnabled: true, activeSection: 'mi-cuenta' } as const;

describe('billing-presence add-ons navigation', () => {
    it.each([
        true,
        false,
        undefined
    ])('canOpenAddonStore=%s gates the add-ons entry', (canOpenAddonStore) => {
        const model = buildAccountNavModel({ ...BASE, roles: ['USER'], canOpenAddonStore });
        const ids = model.groups.flatMap((group) => group.items.map(({ item }) => item.id));
        expect(ids.includes('addons')).toBe(canOpenAddonStore === true);
        expect(ids).toContain('subscription');
        const shellIds = model.shell.groups.flatMap((group) =>
            group.items.map(({ item }) => item.id)
        );
        expect(shellIds.includes('addons')).toBe(canOpenAddonStore === true);
    });
});

/**
 * The effective permissions the seed grants each role, for the verticals only.
 * HOS-2562: «Asistentes de IA» reads PERMISSIONS (never roles), so a test that
 * means "a host" passes a host's permissions.
 */
const VERTICAL_PERMISSIONS_BY_ROLE: Readonly<Record<string, readonly PermissionEnum[]>> = {
    HOST: [PermissionEnum.ACCOMMODATION_CREATE],
    VENUE_OWNER: [PermissionEnum.VENUE_EDIT_OWN],
    EXPERIENCE_OWNER: [PermissionEnum.EXPERIENCE_EDIT_OWN],
    EDITOR: [PermissionEnum.POST_CREATE, PermissionEnum.EVENT_CREATE]
};
const permissionsFor = (roles: readonly string[] | null): readonly string[] =>
    (roles ?? []).flatMap((role) => VERTICAL_PERMISSIONS_BY_ROLE[role] ?? []);
const groupIds = (model: ReturnType<typeof buildAccountNavModel>) =>
    model.groups.map((entry) => entry.group.id);

describe('buildAccountNavModel: groups per role set', () => {
    it('a tourist-only user sees the account and tourist groups, tourist last', () => {
        const model = buildAccountNavModel({ ...BASE, roles: ['USER'] });
        const ids = groupIds(model);
        expect(ids[0]).toBe('cuenta');
        expect(ids.at(-1)).toBe('turista');
        expect(ids).not.toContain('anfitrion');
        expect(ids).not.toContain('proveedor');
    });

    it('a HOST + VENUE_OWNER sees both management groups, still ending in tourist', () => {
        const model = buildAccountNavModel({
            ...BASE,
            roles: ['HOST', 'VENUE_OWNER'],
            permissions: permissionsFor(['HOST', 'VENUE_OWNER'])
        });
        const ids = groupIds(model);
        expect(ids).toContain('anfitrion');
        expect(ids).toContain('comercio-venue');
        expect(ids).not.toContain('comercio-experience');
        expect(ids.at(-1)).toBe('turista');
    });

    it('the provider group sits right before tourist when the account owns a listing', () => {
        const model = buildAccountNavModel({
            ...BASE,
            roles: ['USER'],
            ownsHostTradeListing: true
        });
        const ids = groupIds(model);
        expect(ids.at(-1)).toBe('turista');
        expect(ids.at(-2)).toBe('proveedor');
    });

    it('a null role set still builds the ungated groups', () => {
        const model = buildAccountNavModel({ ...BASE, roles: null });
        expect(groupIds(model)).toContain('cuenta');
    });
});

describe('buildAccountNavModel: active state', () => {
    it('marks the matching item active and opens its group', () => {
        const model = buildAccountNavModel({
            ...BASE,
            roles: ['USER'],
            activeSection: 'editar'
        });
        const active = model.groups.flatMap((entry) => entry.items).filter((item) => item.active);
        expect(active).toHaveLength(1);
        expect(active[0]?.item.href).toBe('mi-cuenta/editar');
        const group = model.groups.find((entry) => entry.containsActive);
        expect(group?.defaultOpen).toBe(true);
        expect(model.activeLabelKey).toBe(active[0]?.item.i18nKey);
    });

    it('keeps the legacy default (all open but turista) while the shell opens only the active group', () => {
        const model = buildAccountNavModel({
            roles: ['HOST'],
            permissions: permissionsFor(['HOST']),
            ownsHostTradeListing: false,
            mcpEnabled: true,
            activeSection: 'editar'
        });
        const turista = model.groups.find((entry) => entry.group.id === 'turista');
        const anfitrion = model.groups.find((entry) => entry.group.id === 'anfitrion');
        expect(anfitrion?.defaultOpen).toBe(true);
        expect(turista?.defaultOpen).toBe(false);
        expect(anfitrion?.shellDefaultOpen).toBe(false);
        expect(model.groups.filter((entry) => entry.shellDefaultOpen)).toHaveLength(1);
    });

    it.each([
        'publica',
        'partner',
        'aliados'
    ])('opens the first headed group in the shell when %s matches no item', (activeSection) => {
        const model = buildAccountNavModel({
            roles: ['HOST'],
            ownsHostTradeListing: false,
            mcpEnabled: true,
            activeSection
        });
        const open = model.groups.filter((entry) => entry.shellDefaultOpen);
        expect(open).toHaveLength(1);
        expect(open[0]).toBe(model.groups.find((entry) => !entry.suppressHeader));
    });

    it('falls back to the generic menu label when nothing is active', () => {
        const model = buildAccountNavModel({
            ...BASE,
            roles: ['USER'],
            activeSection: 'does-not-exist'
        });
        expect(model.activeLabelKey).toBe(ACCOUNT_MENU_LABEL_KEY);
    });

    it('maps the two inbox pages through the section overrides', () => {
        expect(getActiveSectionKey({ href: 'mi-cuenta/consultas' })).toBe('messages');
        expect(getActiveSectionKey({ href: 'mi-cuenta/consultas-propietario' })).toBe(
            'owner-messages'
        );
        expect(getActiveSectionKey({ href: 'mi-cuenta' })).toBe('mi-cuenta');
        expect(getActiveSectionKey({ href: 'mi-cuenta/editar' })).toBe('editar');
    });

    it('lights the guest inbox for activeSection=messages', () => {
        const model = buildAccountNavModel({
            ...BASE,
            roles: ['USER'],
            activeSection: 'messages'
        });
        const active = model.groups.flatMap((entry) => entry.items).find((item) => item.active);
        expect(active?.item.href).toBe('mi-cuenta/consultas');
    });
});

describe('buildAccountNavModel: gated entries', () => {
    it('lists AI assistants only for a real client while MCP is on (HOS-2562)', () => {
        const aiCount = (input: {
            readonly roles: readonly string[];
            readonly permissions: readonly string[];
            readonly mcpEnabled: boolean;
        }) =>
            buildAccountNavModel({ ...BASE, ...input })
                .groups.flatMap((entry) => entry.items)
                .filter((item) => item.item.id === 'aiAssistants').length;
        const host = { roles: ['HOST'], permissions: permissionsFor(['HOST']) };
        const tourist = { roles: ['USER'], permissions: [] };
        expect(aiCount({ ...host, mcpEnabled: true })).toBe(1);
        expect(aiCount({ ...host, mcpEnabled: false })).toBe(0);
        expect(aiCount({ ...tourist, mcpEnabled: true })).toBe(0);
        expect(aiCount({ ...tourist, mcpEnabled: false })).toBe(0);
    });

    it('never lets a role decide: a HOST role without the permission gets no AI assistants', () => {
        const items = buildAccountNavModel({ ...BASE, roles: ['HOST'], permissions: [] })
            .groups.flatMap((entry) => entry.items)
            .map((item) => item.item.id);
        expect(items).not.toContain('aiAssistants');
    });

    it('counts a partner-only account as a client (row ownership)', () => {
        const items = buildAccountNavModel({
            ...BASE,
            roles: ['USER'],
            permissions: [],
            ownsPartner: true
        })
            .groups.flatMap((entry) => entry.items)
            .map((item) => item.item.id);
        expect(items).toContain('aiAssistants');
    });

    it('suppresses the header of a single-item cajón group only', () => {
        const model = buildAccountNavModel({
            ...BASE,
            roles: ['USER'],
            ownsHostTradeListing: true
        });
        const provider = model.groups.find((entry) => entry.group.id === 'proveedor');
        expect(provider?.suppressHeader).toBe(true);
        const account = model.groups.find((entry) => entry.group.id === 'cuenta');
        expect(account?.suppressHeader).toBe(false);
    });

    it('returns the discovery doors with a resolved label key', () => {
        const model = buildAccountNavModel({ ...BASE, roles: ['USER'] });
        for (const door of model.doors) {
            expect(door.labelKey).toMatch(/^account\./);
        }
    });
});

describe('buildAccountNavModel: zoned shell (HOS-2551)', () => {
    interface ShellInput {
        readonly roles: readonly string[];
        readonly activeSection: string;
        readonly ownsHostTradeListing?: boolean;
        readonly ownsPartner?: boolean;
        readonly mcpEnabled?: boolean;
    }
    const shellFor = ({
        roles,
        activeSection,
        ownsHostTradeListing = false,
        ownsPartner = false,
        mcpEnabled = true
    }: ShellInput) =>
        buildAccountNavModel({
            roles,
            permissions: permissionsFor(roles),
            ownsHostTradeListing,
            ownsPartner,
            mcpEnabled,
            activeSection
        }).shell;
    type Shell = ReturnType<typeof shellFor>;
    const groupIds = (shell: Shell) => shell.groups.map((entry) => entry.group.id);
    const itemIds = (shell: Shell) =>
        shell.groups.flatMap((entry) => entry.items.map((item) => item.item.id));
    const itemsOf = (shell: Shell, id: string) =>
        shell.groups.find((entry) => entry.group.id === id)?.items.map((item) => item.item.id);

    describe('personal zone', () => {
        it('a client sees Inicio, Mi perfil (with AI assistants) and Mis viajes', () => {
            const shell = shellFor({ roles: ['HOST'], activeSection: 'editar' });
            expect(shell.mode).toBe('personal');
            expect(groupIds(shell)).toEqual(['inicio', 'perfil', 'turista']);
            expect(itemsOf(shell, 'inicio')).toEqual(['dashboard']);
            expect(itemsOf(shell, 'perfil')).toEqual([
                'editProfile',
                'subscription',
                'referrals',
                'preferences',
                'newsletter',
                'aiAssistants'
            ]);
            expect(itemsOf(shell, 'turista')).toEqual([
                'favorites',
                'searchHistory',
                'reservations',
                'venueNotifications',
                'alerts',
                'exclusiveDeals',
                'recommendations',
                'reviews',
                'inbox'
            ]);
        });

        it.each([
            ['HOST', 'editar'],
            ['USER', 'mi-cuenta'],
            ['USER', 'novedades'],
            ['HOST', 'ayuda'],
            ['HOST', 'propiedades']
        ])('a %s on %s gets no «Qué hay de nuevo» or «Ayuda» entry: they are header icons (HOS-2550)', (role, activeSection) => {
            const ids = itemIds(shellFor({ roles: [role], activeSection }));
            expect(ids).not.toContain('whatsNew');
            expect(ids).not.toContain('help');
        });

        it('labels the zone groups Inicio, Mi perfil and Mis viajes', () => {
            const shell = shellFor({ roles: ['HOST'], activeSection: 'editar' });
            const keyOf = (id: string) =>
                shell.groups.find((entry) => entry.group.id === id)?.group.i18nKey;
            expect(keyOf('perfil')).toBe('account.nav.groupProfile');
            expect(keyOf('turista')).toBe('account.nav.groupTrips');
            expect(shell.groups[0]?.items[0]?.item.i18nKey).toBe('account.nav.home');
            expect(shell.groups[0]?.suppressHeader).toBe(true);
        });

        it('opens only the group holding the current page and keeps the doors', () => {
            const model = buildAccountNavModel({
                roles: ['HOST'],
                permissions: permissionsFor(['HOST']),
                ownsHostTradeListing: false,
                mcpEnabled: true,
                activeSection: 'favoritos'
            });
            const open = model.shell.groups.filter((entry) => entry.shellDefaultOpen);
            expect(open.map((entry) => entry.group.id)).toEqual(['turista']);
            expect(model.shell.doors).toEqual(model.doors);
        });

        it.each([
            'mi-cuenta',
            'novedades',
            'publica'
        ])('opens every titled personal group when %s is not in one', (activeSection) => {
            const shell = shellFor({ roles: ['HOST'], activeSection });
            const open = shell.groups.filter((entry) => entry.shellDefaultOpen);
            expect(open.map((entry) => entry.group.id)).toEqual(['perfil', 'turista']);
        });

        it('a pure tourist on /mi-cuenta/ also gets Mi perfil and Mis viajes open', () => {
            const shell = shellFor({ roles: ['USER'], activeSection: 'mi-cuenta' });
            const open = shell.groups.filter((entry) => entry.shellDefaultOpen);
            expect(open.map((entry) => entry.group.id)).toEqual(['perfil', 'turista']);
        });

        it.each([
            'mi-cuenta',
            'editar',
            'suscripcion',
            'preferencias',
            'newsletter',
            'asistentes-ia',
            'novedades',
            'favoritos',
            'messages',
            'resenas',
            'publica',
            'aliados'
        ])('treats activeSection=%s as the personal zone', (activeSection) => {
            expect(shellFor({ roles: ['HOST'], activeSection }).mode).toBe('personal');
        });

        it('keeps the business zone on the help center for a host (HOS-2610 F-30)', () => {
            const shell = shellFor({ roles: ['HOST'], activeSection: 'ayuda' });
            expect(shell.mode).toBe('business');
            expect(itemIds(shell)).toContain('properties');
        });

        it('keeps the personal zone on the help center for a tourist (HOS-2610 F-30)', () => {
            expect(shellFor({ roles: ['USER'], activeSection: 'ayuda' }).mode).toBe('personal');
        });

        it('never lists a business entry', () => {
            const ids = itemIds(
                shellFor({ roles: ['HOST', 'VENUE_OWNER'], activeSection: 'mi-cuenta' })
            );
            expect(ids).not.toContain('properties');
            expect(ids).not.toContain('venue-listings');
            expect(ids).not.toContain('provider');
        });

        it('drops the AI-assistants entry for a client when MCP is off (no hidden copy)', () => {
            const shell = shellFor({ roles: ['HOST'], activeSection: 'editar', mcpEnabled: false });
            expect(itemIds(shell)).not.toContain('aiAssistants');
        });
    });

    describe('pure tourist', () => {
        it('sees only the personal zone, without AI assistants', () => {
            const shell = shellFor({ roles: ['USER'], activeSection: 'mi-cuenta' });
            expect(shell.mode).toBe('personal');
            expect(itemsOf(shell, 'perfil')).toEqual([
                'editProfile',
                'subscription',
                'referrals',
                'preferences',
                'newsletter'
            ]);
            expect(itemIds(shell)).not.toContain('aiAssistants');
        });

        it('does not see AI assistants even on the AI assistants page', () => {
            const shell = shellFor({ roles: ['USER'], activeSection: 'asistentes-ia' });
            expect(itemIds(shell)).not.toContain('aiAssistants');
        });

        it('on a business page sees no vertical at all', () => {
            const shell = shellFor({ roles: ['USER'], activeSection: 'propiedades' });
            expect(shell.mode).toBe('business');
            expect(shell.groups).toEqual([]);
        });
    });

    describe('business zone', () => {
        it.each([
            'host-dashboard',
            'propiedades',
            'owner-messages',
            'promociones',
            'directorio-proveedores',
            'usos-de-beneficio',
            'comercio-venue',
            'comercio-experience',
            'publicaciones',
            'eventos',
            'partner',
            'proveedor'
        ])('treats activeSection=%s as the business zone', (activeSection) => {
            expect(shellFor({ roles: ['HOST'], activeSection }).mode).toBe('business');
        });

        it('lists only the verticals the person has, current group open, no doors', () => {
            const shell = shellFor({
                roles: ['HOST', 'VENUE_OWNER', 'EDITOR'],
                activeSection: 'publicaciones',
                ownsHostTradeListing: true
            });
            expect(groupIds(shell)).toEqual([
                'anfitrion',
                'comercio-venue',
                'editorial',
                'proveedor'
            ]);
            expect(
                shell.groups
                    .filter((entry) => entry.shellDefaultOpen)
                    .map((entry) => entry.group.id)
            ).toEqual(['editorial']);
            expect(shell.doors).toEqual([]);
            expect(itemIds(shell)).not.toContain('favorites');
            expect(itemIds(shell)).not.toContain('editProfile');
        });

        it('adds the partner group when the account owns a partner row', () => {
            const model = buildAccountNavModel({
                roles: ['HOST'],
                permissions: permissionsFor(['HOST']),
                ownsHostTradeListing: false,
                ownsPartner: true,
                mcpEnabled: true,
                activeSection: 'partner'
            });
            expect(groupIds(model.shell)).toEqual(['anfitrion', 'partner']);
            expect(model.activeLabelKey).toBe('account.nav.partner');
        });

        it('renders a single vertical header-less', () => {
            const shell = shellFor({ roles: ['HOST'], activeSection: 'propiedades' });
            expect(groupIds(shell)).toEqual(['anfitrion']);
            expect(shell.groups[0]?.suppressHeader).toBe(true);
        });

        it('a provider-only account sees its provider entry and counts as a client', () => {
            const business = shellFor({
                roles: ['USER'],
                activeSection: 'proveedor',
                ownsHostTradeListing: true
            });
            expect(itemIds(business)).toEqual(['provider']);
            const personal = shellFor({
                roles: ['USER'],
                activeSection: 'editar',
                ownsHostTradeListing: true
            });
            expect(itemIds(personal)).toContain('aiAssistants');
        });
    });
});
