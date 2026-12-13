/**
 * @file business-page.test.ts
 * @description HOS-2756 AC-17, AC-25, AC-26 and AC-27: the section model of
 * `/mi-cuenta/negocios` per persona, built from the nav model (groups and
 * permissions, never a role).
 */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    type BusinessListingInput,
    type BusinessListingsSection,
    type BusinessRowsSection,
    buildBusinessPageModel,
    buildListingHubPath,
    buildListingRows
} from '../../../src/lib/account/business-page';
import { buildAccountNavModel } from '../../../src/lib/account-nav-model';

const P = PermissionEnum;
const ADMIN_URL = 'https://admin.example.test';
const HOST = [P.ACCOMMODATION_CREATE, P.HOST_TRADE_VIEW] as const;

function pageFor({
    permissions = [],
    ownsPartner = false,
    listings = [],
    adminPanelUrl = ADMIN_URL,
    loadState
}: {
    permissions?: readonly string[];
    ownsPartner?: boolean;
    listings?: readonly BusinessListingInput[];
    adminPanelUrl?: string | null;
    loadState?: 'ok' | 'failed';
}) {
    const navModel = buildAccountNavModel({
        roles: null,
        permissions,
        ownsHostTradeListing: false,
        ownsPartner,
        mcpEnabled: false,
        activeSection: 'negocios'
    });
    return buildBusinessPageModel({
        navModel,
        locale: 'es',
        permissions,
        ownsPartner,
        adminPanelUrl: adminPanelUrl ?? undefined,
        listings,
        loadState
    });
}

const ids = (model: ReturnType<typeof pageFor>) => model.sections.map((section) => section.id);
const rowsOf = (model: ReturnType<typeof pageFor>, id: string) =>
    (model.sections.find((section) => section.id === id) as BusinessRowsSection | undefined)?.rows;
const listingsOf = (model: ReturnType<typeof pageFor>) =>
    model.sections.find((section) => section.id === 'listings') as
        | BusinessListingsSection
        | undefined;

const ACCOMMODATION: BusinessListingInput = {
    id: 'a1',
    vertical: 'accommodation',
    name: 'Cabañas del Río',
    publicationStatus: 'PUBLISHED'
};

describe('buildBusinessPageModel per persona', () => {
    it('host with accommodations: Mis fichas, Para anfitriones, no admin, no owner accesses', () => {
        const model = pageFor({ permissions: HOST, listings: [ACCOMMODATION] });
        expect(model.titleKey).toBe('account.tabs.business');
        expect(ids(model)).toEqual(['listings', 'hosts']);
        expect(rowsOf(model, 'hosts')?.map((row) => row.id)).toEqual([
            'providerDirectory',
            'benefitUsages'
        ]);
        expect(listingsOf(model)?.listings).toHaveLength(1);
        expect(listingsOf(model)?.emptyRows).toEqual([]);
    });

    it('AC-25: host plus venue, experience and partner lists one row per listing with its hub', () => {
        const listings: BusinessListingInput[] = [
            ACCOMMODATION,
            { id: 'a2', vertical: 'accommodation', name: 'Casa', publicationStatus: 'DRAFT' },
            { id: 'v1', vertical: 'venue', name: 'Parrilla', publicationStatus: 'PUBLISHED' },
            { id: 'e1', vertical: 'experience', name: 'Kayak', publicationStatus: 'DRAFT' },
            { id: 'p1', vertical: 'partner', name: 'Aliado SA', publicationStatus: 'PUBLISHED' }
        ];
        const model = pageFor({
            permissions: [...HOST, P.VENUE_EDIT_OWN, P.EXPERIENCE_EDIT_OWN],
            ownsPartner: true,
            listings
        });
        const rows = listingsOf(model)?.listings ?? [];
        expect(rows.map((row) => [row.id, row.vertical, row.path])).toEqual([
            ['a1', 'accommodation', 'mi-cuenta/propiedades/a1/editar'],
            ['a2', 'accommodation', 'mi-cuenta/propiedades/a2/editar'],
            ['v1', 'venue', 'mi-cuenta/comercio/venue/v1/editar'],
            ['e1', 'experience', 'mi-cuenta/comercio/experience/e1/editar'],
            ['p1', 'partner', 'mi-cuenta/partner']
        ]);
        expect(
            rows.every((row) =>
                row.verticalLabelKey.startsWith('account.pages.business.verticals.')
            )
        ).toBe(true);
        // The dashboards and lists stay reachable from the page.
        expect(listingsOf(model)?.areaRows.map((row) => row.id)).toEqual([
            'hostDashboard',
            'venueDashboard',
            'experienceDashboard',
            'properties',
            'venue-listings',
            'experience-listings'
        ]);
    });

    it('lists every listing, with no cap', () => {
        const many = Array.from({ length: 150 }, (_, index) => ({
            id: `a${index}`,
            vertical: 'accommodation' as const,
            name: `Alojamiento ${index}`,
            publicationStatus: 'PUBLISHED'
        }));
        const model = pageFor({ permissions: HOST, listings: many });
        expect(listingsOf(model)?.listings).toHaveLength(150);
    });

    it('AC-26: an editor-only account is titled «Mi contenido» and only Contenido renders', () => {
        const model = pageFor({ permissions: [P.POST_CREATE, P.EVENT_CREATE] });
        expect(model.titleKey).toBe('account.tabs.content');
        expect(ids(model)).toEqual(['content']);
        expect(rowsOf(model, 'content')?.map((row) => row.id)).toEqual(['myPosts', 'myEvents']);
    });

    it('super admin without listings: admin panel plus owner accesses, no empty state', () => {
        const model = pageFor({
            permissions: [
                P.ACCESS_PANEL_ADMIN,
                P.ACCOMMODATION_CREATE,
                P.VENUE_EDIT_ALL,
                P.EXPERIENCE_EDIT_ALL
            ]
        });
        expect(model.titleKey).toBe('account.tabs.business');
        expect(ids(model)).toEqual(['admin', 'hosts', 'ownerAccess']);
        expect(rowsOf(model, 'ownerAccess')?.map((row) => row.id)).toEqual([
            'hostDashboard',
            'venueDashboard',
            'experienceDashboard'
        ]);
        expect(rowsOf(model, 'admin')?.[0]?.path).toBe(ADMIN_URL);
    });

    it('super admin that owns a listing gets Mis fichas and no owner accesses', () => {
        const model = pageFor({
            permissions: [P.ACCESS_PANEL_ADMIN, P.ACCOMMODATION_CREATE],
            listings: [ACCOMMODATION]
        });
        expect(ids(model)).toContain('listings');
        expect(ids(model)).not.toContain('ownerAccess');
    });

    it('AC-27: an actor without ACCESS_PANEL_ADMIN gets no admin section', () => {
        const model = pageFor({ permissions: HOST, listings: [ACCOMMODATION] });
        expect(ids(model)).not.toContain('admin');
    });

    it('hides the admin section when the admin URL is not configured', () => {
        const model = pageFor({
            permissions: [P.ACCESS_PANEL_ADMIN, P.ACCOMMODATION_CREATE],
            adminPanelUrl: null,
            listings: [ACCOMMODATION]
        });
        expect(ids(model)).not.toContain('admin');
    });

    it('a business actor with no listing yet gets the empty state with the publish entry', () => {
        const model = pageFor({ permissions: HOST });
        const section = listingsOf(model);
        expect(section?.listings).toEqual([]);
        expect(section?.emptyRows.map((row) => row.path)).toEqual(['mi-cuenta/publica']);
        expect(section?.areaRows).toEqual([]);
    });

    it('a failed read shows no empty state', () => {
        const model = pageFor({ permissions: HOST, loadState: 'failed' });
        const section = listingsOf(model);
        expect(section?.loadState).toBe('failed');
        expect(section?.emptyRows).toEqual([]);
    });

    it('a pure tourist gets no section', () => {
        expect(pageFor({}).sections).toEqual([]);
    });

    it('page order follows the spec', () => {
        const model = pageFor({
            permissions: [P.ACCESS_PANEL_ADMIN, ...HOST, P.POST_CREATE, P.EVENT_CREATE],
            listings: [ACCOMMODATION]
        });
        expect(ids(model)).toEqual(['admin', 'listings', 'hosts', 'content']);
    });
});

describe('buildListingRows', () => {
    it('maps the publication state to a word key and a tone, and shows no pending badge', () => {
        const [row] = buildListingRows({ listings: [ACCOMMODATION] });
        expect(row?.statusLabelKey).toBe('host.properties.card.status.PUBLISHED');
        expect(row?.statusTone).toBe('success');
        expect(row).not.toHaveProperty('pending');
    });

    it('uses the partner words for a partner page and none when it has no state', () => {
        const [partner, bare] = buildListingRows({
            listings: [
                { id: 'p', vertical: 'partner', name: 'P', publicationStatus: 'REVOKED' },
                { id: 'q', vertical: 'partner', name: 'Q', publicationStatus: null }
            ]
        });
        expect(partner?.statusLabelKey).toBe('account.pages.business.partnerStatus.REVOKED');
        expect(bare?.statusLabelKey).toBeNull();
    });
});

describe('buildListingHubPath', () => {
    it('points each vertical at its hub', () => {
        expect(buildListingHubPath({ vertical: 'accommodation', id: 'x' })).toBe(
            'mi-cuenta/propiedades/x/editar'
        );
        expect(buildListingHubPath({ vertical: 'venue', id: 'x' })).toBe(
            'mi-cuenta/comercio/venue/x/editar'
        );
        expect(buildListingHubPath({ vertical: 'partner', id: 'x' })).toBe('mi-cuenta/partner');
    });
});
