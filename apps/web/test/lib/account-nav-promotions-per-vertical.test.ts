import { PermissionEnum as P } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildAccountNavModel } from '../../src/lib/account-nav-model';
import {
    EXPERIENCE_PROMOTIONS_ENTRY_PATH,
    VENUE_PROMOTIONS_ENTRY_PATH
} from '../../src/lib/routes';

const PROMOTIONS_HREF = 'mi-cuenta/promociones';
/** HOS-2770: the venue item opens the venue's own promotions, never the host page. */
const PROMOTIONS_HREFS: readonly string[] = [
    PROMOTIONS_HREF,
    VENUE_PROMOTIONS_ENTRY_PATH,
    EXPERIENCE_PROMOTIONS_ENTRY_PATH
];

const shellOf = ({
    permissions,
    activeSection = 'mi-cuenta'
}: {
    readonly permissions: readonly string[];
    readonly activeSection?: string;
}) =>
    buildAccountNavModel({
        roles: null,
        permissions,
        ownsHostTradeListing: false,
        ownsPartner: false,
        mcpEnabled: false,
        activeSection
    }).shell;

const groupItems = (shell: ReturnType<typeof shellOf>, groupId: string) =>
    shell.groups.find((entry) => entry.group.id === groupId)?.items.map((it) => it.item) ?? [];

const promoHrefs = (shell: ReturnType<typeof shellOf>) =>
    shell.groups.flatMap((entry) =>
        entry.items
            .filter((it) => PROMOTIONS_HREFS.includes(it.item.href))
            .map(() => entry.group.id)
    );

describe('promotions live under each vertical that supports them', () => {
    it('a pure venue owner sees promotions in the venue group and nothing host-labelled', () => {
        const permissions = [P.VENUE_EDIT_OWN, P.OWNER_PROMOTION_VIEW_OWN];
        const business = shellOf({ permissions, activeSection: 'promociones' });
        expect(business.mode).toBe('business');
        expect(business.groups.map((entry) => entry.group.id)).toEqual(['comercio-venue']);
        expect(promoHrefs(business)).toEqual(['comercio-venue']);

        const personal = shellOf({ permissions });
        expect(personal.zoneLinks.map((link) => link.id)).toEqual(['comercio-venue']);
        expect(personal.zoneLinks.some((link) => link.i18nKey === 'account.nav.properties')).toBe(
            false
        );
    });

    it('a host sees promotions in the host group and a host row to the host dashboard', () => {
        const permissions = [P.ACCOMMODATION_CREATE, P.OWNER_PROMOTION_VIEW_OWN];
        const business = shellOf({ permissions, activeSection: 'promociones' });
        expect(promoHrefs(business)).toEqual(['anfitrion']);
        expect(
            business.groups.find((entry) => entry.group.id === 'anfitrion')?.containsActive
        ).toBe(true);

        const hostLink = shellOf({ permissions }).zoneLinks.find((link) => link.id === 'anfitrion');
        expect(hostLink?.href).toBe('mi-cuenta/host-dashboard');
        expect(hostLink?.i18nKey).toBe('account.nav.properties');
    });

    it('host plus venue sees promotions in both groups, only the host one highlighted on the host page, row to host dashboard', () => {
        const permissions = [P.ACCOMMODATION_CREATE, P.VENUE_EDIT_OWN, P.OWNER_PROMOTION_VIEW_OWN];
        const business = shellOf({ permissions, activeSection: 'promociones' });
        expect(promoHrefs(business)).toEqual(['anfitrion', 'comercio-venue']);
        // HOS-2770: the venue item no longer points at the host promotions page,
        // so standing on that page highlights only the host group.
        expect(
            business.groups.filter((entry) => entry.containsActive).map((entry) => entry.group.id)
        ).toEqual(['anfitrion']);
        expect(
            business.groups.filter((entry) => entry.shellDefaultOpen).map((entry) => entry.group.id)
        ).toEqual(['anfitrion']);

        const links = shellOf({ permissions }).zoneLinks;
        expect(links.find((link) => link.id === 'anfitrion')?.href).toBe(
            'mi-cuenta/host-dashboard'
        );
        expect(links.find((link) => link.id === 'comercio-venue')?.href).toBe(
            'mi-cuenta/tablero-locales'
        );
    });

    it('an experience-only owner sees promotions in the experience group, never the host one (HOS-2705)', () => {
        const permissions = [P.EXPERIENCE_EDIT_OWN, P.OWNER_PROMOTION_VIEW_OWN];
        const business = shellOf({ permissions, activeSection: 'comercio-experience' });
        expect(promoHrefs(business)).toEqual(['comercio-experience']);
        expect(groupItems(business, 'anfitrion')).toEqual([]);
    });

    it('an experience entry still needs the promotions permission (HOS-2705)', () => {
        const business = shellOf({
            permissions: [P.EXPERIENCE_EDIT_OWN],
            activeSection: 'comercio-experience'
        });
        expect(promoHrefs(business)).toEqual([]);
    });

    it('the promotions permission alone, without any vertical, shows no group', () => {
        const business = shellOf({
            permissions: [P.OWNER_PROMOTION_VIEW_OWN],
            activeSection: 'promociones'
        });
        expect(business.groups).toEqual([]);
    });

    it('the provider directory alone does not keep a host group alive for a non-host', () => {
        const business = shellOf({
            permissions: [P.HOST_TRADE_VIEW],
            activeSection: 'promociones'
        });
        expect(business.groups.some((entry) => entry.group.id === 'anfitrion')).toBe(false);
    });

    it('a venue promotions entry still needs the promotions permission', () => {
        const business = shellOf({ permissions: [P.VENUE_EDIT_OWN], activeSection: 'promociones' });
        expect(promoHrefs(business)).toEqual([]);
    });
});
