import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildAccountNavModel } from '../../src/lib/account-nav-model';
import { getActiveSectionKey } from '../../src/lib/account-nav-section';
import { buildFullAccountMenu, buildShellNavModel } from '../../src/lib/account-nav-shell';

const base = {
    roles: null,
    permissions: [],
    ownsHostTradeListing: false,
    ownsPartner: false,
    mcpEnabled: false,
    activeSection: 'mi-cuenta'
} as const;

describe('full account menu and zone links', () => {
    it('retains publisher eligibility even when desktop shortcut eligibility is narrower', () => {
        const input = {
            ...base,
            permissions: [PermissionEnum.POST_UPDATE, PermissionEnum.VENUE_EDIT_ALL]
        };
        const model = buildAccountNavModel(input);
        const full = buildFullAccountMenu({ ...input, groups: model.groups, doors: model.doors });
        expect(full.groups.map((entry) => entry.group.id)).toEqual([
            'inicio',
            'comercio-venue',
            'editorial',
            'perfil',
            'turista'
        ]);
        expect(
            full.groups
                .flatMap((entry) => entry.items)
                .some((entry) => entry.item.id === 'aiAssistants')
        ).toBe(false);
    });
    it('normalizes browser pathnames before resolving the active entry', () => {
        expect(getActiveSectionKey({ href: '/es/mi-cuenta/' })).toBe('mi-cuenta');
        expect(getActiveSectionKey({ href: '/pt/mi-cuenta/consultas/' })).toBe('messages');
        expect(getActiveSectionKey({ href: '/en/mi-cuenta/editar/' })).toBe('editar');
    });
    it('keeps every business vertical and ownership-only group in catalog order', () => {
        const input = {
            ...base,
            permissions: [
                PermissionEnum.ACCOMMODATION_CREATE,
                PermissionEnum.VENUE_EDIT_OWN,
                PermissionEnum.EXPERIENCE_EDIT_OWN,
                PermissionEnum.POST_CREATE
            ],
            ownsPartner: true,
            ownsHostTradeListing: true
        };
        const model = buildAccountNavModel(input);
        const full = buildFullAccountMenu({ ...input, groups: model.groups, doors: model.doors });
        expect(full.groups.map((entry) => entry.group.id)).toEqual([
            'inicio',
            'anfitrion',
            'comercio-venue',
            'comercio-experience',
            'editorial',
            'partner',
            'proveedor',
            'perfil',
            'turista'
        ]);
    });
    it.each([
        [[], [], ['inicio', 'perfil', 'turista']],
        [
            [PermissionEnum.ACCOMMODATION_CREATE],
            ['anfitrion'],
            ['inicio', 'anfitrion', 'perfil', 'turista']
        ],
        [
            [PermissionEnum.ACCOMMODATION_CREATE, PermissionEnum.VENUE_EDIT_OWN],
            ['anfitrion', 'comercio-venue'],
            ['inicio', 'anfitrion', 'comercio-venue', 'perfil', 'turista']
        ],
        [[PermissionEnum.POST_CREATE], ['editorial'], ['inicio', 'editorial', 'perfil', 'turista']]
    ])('composes the full menu for permissions %j', (permissions, verticals, expected) => {
        const input = { ...base, permissions };
        const model = buildAccountNavModel(input);
        const full = buildFullAccountMenu({ ...input, groups: model.groups, doors: model.doors });
        expect(full.groups.map((entry) => entry.group.id)).toEqual(expected);
        expect(model.shell.zoneLinks.map((link) => link.id)).toEqual(verticals);
        expect(full.doors).toEqual(model.doors);
    });

    it('keeps ownership-only groups in catalog order and one business return link', () => {
        const input = {
            ...base,
            ownsPartner: true,
            ownsHostTradeListing: true,
            activeSection: 'proveedor'
        };
        const model = buildAccountNavModel(input);
        const full = buildFullAccountMenu({ ...input, groups: model.groups, doors: model.doors });
        expect(full.groups.map((entry) => entry.group.id)).toEqual([
            'inicio',
            'partner',
            'proveedor',
            'perfil',
            'turista'
        ]);
        // The way back is the sidebar's own link, not a zone link.
        expect(model.shell.zoneLinks).toEqual([]);
    });

    it.each([
        [true, [], false, false],
        [false, [PermissionEnum.ACCOMMODATION_CREATE], false, false],
        [true, [PermissionEnum.ACCOMMODATION_CREATE], false, true],
        [true, [], true, true],
        [true, [PermissionEnum.POST_CREATE], false, true]
    ])('preserves the shared MCP real-client gate (%j, %j, %j)', (mcpEnabled, permissions, ownsPartner, expected) => {
        const input = { ...base, mcpEnabled, permissions, ownsPartner };
        const model = buildAccountNavModel(input);
        const full = buildFullAccountMenu({ ...input, groups: model.groups, doors: model.doors });
        expect(
            full.groups
                .flatMap((entry) => entry.items)
                .some((entry) => entry.item.id === 'aiAssistants')
        ).toBe(expected);
    });
});

describe('zone link copy and lone-vertical headers (HOS-2622 review)', () => {
    it('names each vertical with its own full phrase in the personal zone', () => {
        // Arrange
        const input = {
            ...base,
            permissions: [PermissionEnum.ACCOMMODATION_CREATE, PermissionEnum.VENUE_EDIT_OWN]
        };
        // Act
        const model = buildAccountNavModel(input);
        // Assert
        expect(model.shell.zoneLinks.map((link) => link.i18nKey)).toEqual([
            'account.nav.properties',
            'account.nav.myVenues'
        ]);
    });

    it('keeps the header of a lone business vertical inside the full sheet', () => {
        // Arrange
        const input = { ...base, permissions: [PermissionEnum.ACCOMMODATION_CREATE] };
        const model = buildAccountNavModel(input);
        // Act
        const full = buildFullAccountMenu({ ...input, groups: model.groups, doors: model.doors });
        // Assert
        const host = full.groups.find((entry) => entry.group.id === 'anfitrion');
        expect(host?.suppressHeader).toBe(false);
    });
});

describe('owner inquiries exist only for accommodations', () => {
    const shellOf = ({ permissions }: { readonly permissions: readonly string[] }) => {
        const input = { ...base, permissions };
        const model = buildAccountNavModel(input);
        const args = { ...input, groups: model.groups, doors: model.doors };
        return {
            model,
            personal: buildShellNavModel(args),
            full: buildFullAccountMenu(args)
        };
    };
    const itemIds = (
        groups: readonly { readonly items: readonly { readonly item: { readonly id: string } }[] }[]
    ) => groups.flatMap((entry) => entry.items.map((it) => it.item.id));

    it.each([
        PermissionEnum.VENUE_EDIT_OWN,
        PermissionEnum.EXPERIENCE_EDIT_OWN
    ])('gives a non-host with CONVERSATION_VIEW_OWN and %s the inbox but no host group', (vertical) => {
        const { model, personal, full } = shellOf({
            permissions: [PermissionEnum.CONVERSATION_VIEW_OWN, vertical]
        });
        for (const groups of [model.groups, personal.groups, full.groups]) {
            expect(groups.some((entry) => entry.group.id === 'anfitrion')).toBe(false);
        }
        expect(itemIds(model.groups)).toContain('ownerMessages');
        expect(itemIds(full.groups)).toContain('ownerMessages');
        expect(personal.zoneLinks.some((link) => link.id === 'anfitrion')).toBe(false);
        expect(personal.zoneLinks.length).toBe(1);
    });

    it('keeps the inbox, the host group and the host zone link for a host', () => {
        const { model, personal, full } = shellOf({
            permissions: [
                PermissionEnum.ACCOMMODATION_CREATE,
                PermissionEnum.CONVERSATION_VIEW_OWN,
                PermissionEnum.VENUE_EDIT_OWN
            ]
        });
        expect(itemIds(model.groups)).toContain('ownerMessages');
        expect(itemIds(full.groups)).toContain('ownerMessages');
        const hostLink = personal.zoneLinks.find((link) => link.id === 'anfitrion');
        expect(hostLink?.href).toContain('mi-cuenta/host-dashboard');
    });
});
