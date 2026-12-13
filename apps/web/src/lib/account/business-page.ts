/**
 * @file business-page.ts
 * @description The section model of `/mi-cuenta/negocios` («Mis negocios» /
 * «Mi contenido», HOS-2756 section 6.5).
 *
 * Pure: it reshapes the {@link AccountNavModel}, which has already gated every
 * entry by effective permissions, plus the owner's listings the page fetched.
 * Nothing here decides from a role and no href is hardcoded for a nav entry:
 * rows come from the model's items. The only paths named here are the partner
 * page (a row-ownership surface) and the publish hub.
 *
 * @module lib/account/business-page
 */

import { AddIcon } from '@repo/icons';
import { PermissionEnum } from '@repo/schemas';
import type { StatusTone } from '@/components/account/ui/status-tone';
import { HOST_DASHBOARD_NAV_ITEM_ID } from '@/config/navigation';
import type { HubRow } from '@/lib/account/hub-pages';
import type { AccountNavItemModel, AccountNavModel } from '@/lib/account-nav-model';
import { resolveBusinessTabKind } from '@/lib/account-nav-tabs';
import { buildAdminPanelItem } from '@/lib/admin-panel-link';
import type { SupportedLocale } from '@/lib/i18n';
import { ACCOUNT_PUBLISH_HUB_PATH } from '@/lib/publish/publish-page-paths';

/** The verticals a «Mis fichas» row can belong to. */
export type BusinessListingVertical = 'accommodation' | 'venue' | 'experience' | 'partner';

/** One owned listing, as the fetchers hand it over. */
export interface BusinessListingInput {
    readonly id: string;
    readonly vertical: BusinessListingVertical;
    readonly name: string;
    /** `PublicationStatusEnum` wire value; `null` when the listing has no publication state to show. */
    readonly publicationStatus: string | null;
}

/** One big row of «Mis fichas». */
export interface BusinessListingRow {
    readonly id: string;
    readonly vertical: BusinessListingVertical;
    readonly name: string;
    /** i18n key of the vertical word. */
    readonly verticalLabelKey: string;
    /** i18n key of the state word, or `null` when the row shows no pill. */
    readonly statusLabelKey: string | null;
    readonly statusTone: StatusTone;
    /** Path under the locale (no leading slash): the listing's hub. */
    readonly path: string;
}

/** State of the «Mis fichas» read. */
export type ListingsLoadState = 'ok' | 'failed';

/** A section made of plain big rows. */
export interface BusinessRowsSection {
    readonly id: 'admin' | 'hosts' | 'content' | 'ownerAccess';
    readonly titleKey: string;
    readonly rows: readonly HubRow[];
}

/** The «Mis fichas» section. */
export interface BusinessListingsSection {
    readonly id: 'listings';
    readonly titleKey: string;
    readonly listings: readonly BusinessListingRow[];
    /** `failed` renders an error line, never the empty state (a failed read is not «no listings»). */
    readonly loadState: ListingsLoadState;
    /** Entry points shown when the actor has no listing yet; empty otherwise. */
    readonly emptyRows: readonly HubRow[];
    /** «Ver panel» / «Ver todos» rows to each area's dashboard and list, from the nav model. */
    readonly areaRows: readonly HubRow[];
}

/** One section of the page. */
export type BusinessSection = BusinessRowsSection | BusinessListingsSection;

/** What the page renders. */
export interface BusinessPageModel {
    /** i18n key of the page title (also the tab word). */
    readonly titleKey: 'account.tabs.business' | 'account.tabs.content';
    /** i18n key of the lead line under the title. */
    readonly descriptionKey: string;
    /** The sections to render, in order. Never contains an inapplicable section. */
    readonly sections: readonly BusinessSection[];
}

/** Id of the nav group whose extras are «Para anfitriones». */
const HOST_GROUP_ID = 'anfitrion';

/** Id of the editorial nav group. */
const EDITORIAL_GROUP_ID = 'editorial';

/** «Para anfitriones» entries, in display order (nav item ids). */
const HOST_EXTRA_ITEM_IDS = ['providerDirectory', 'benefitUsages'] as const;

/** «Contenido» entries, in display order. */
const CONTENT_ITEM_IDS = ['myPosts', 'myEvents'] as const;

/** Owner dashboards, in display order. */
const DASHBOARD_ITEM_IDS = [
    HOST_DASHBOARD_NAV_ITEM_ID,
    'venueDashboard',
    'experienceDashboard'
] as const;

/** «Ver todos» entries: the owner lists and the provider page, in display order. */
const AREA_LIST_ITEM_IDS = [
    'properties',
    'venue-listings',
    'experience-listings',
    'provider'
] as const;

/** Path of the partner page, the hub of a partner listing. */
export const PARTNER_PAGE_PATH = 'mi-cuenta/partner';

/** i18n key of each vertical word. */
export const VERTICAL_LABEL_KEYS: Readonly<Record<BusinessListingVertical, string>> = {
    accommodation: 'account.pages.business.verticals.accommodation',
    venue: 'account.pages.business.verticals.venue',
    experience: 'account.pages.business.verticals.experience',
    partner: 'account.pages.business.verticals.partner'
};

/** Tone of each publication state. */
const STATUS_TONES: Readonly<Record<string, StatusTone>> = {
    PUBLISHED: 'success',
    DRAFT: 'neutral',
    UNPUBLISHED_BY_BILLING: 'warning',
    ARCHIVED: 'neutral',
    MODERATED: 'danger',
    PURGED: 'neutral'
};

/** i18n key of the state words shared with the owner lists. */
const STATUS_LABEL_KEY_PREFIX = 'host.properties.card.status.';

/** i18n key of the partner page state words (the partner has no publication enum). */
const PARTNER_STATUS_LABEL_KEY_PREFIX = 'account.pages.business.partnerStatus.';

/**
 * Path of a listing's hub. Accommodations and venue/experience listings go to
 * their editor hub; the partner page is its own hub.
 *
 * @param input - Options object.
 * @param input.vertical - The listing's vertical.
 * @param input.id - The listing's id.
 * @returns A path under the locale, no leading slash.
 */
export function buildListingHubPath({
    vertical,
    id
}: {
    readonly vertical: BusinessListingVertical;
    readonly id: string;
}): string {
    if (vertical === 'partner') return PARTNER_PAGE_PATH;
    if (vertical === 'accommodation') return `mi-cuenta/propiedades/${id}/editar`;
    return `mi-cuenta/comercio/${vertical}/${id}/editar`;
}

/**
 * Turns the fetched listings into rows: name, vertical, state and the hub link.
 * The input order is kept, so the caller decides how the verticals are grouped.
 *
 * @param input - Options object.
 * @param input.listings - The owned listings.
 * @returns One row per listing. No row carries a pending badge (none is known yet).
 */
export function buildListingRows({
    listings
}: {
    readonly listings: readonly BusinessListingInput[];
}): readonly BusinessListingRow[] {
    return listings.map((listing) => {
        const isPartner = listing.vertical === 'partner';
        const status = listing.publicationStatus;
        const statusLabelKey =
            status === null
                ? null
                : `${isPartner ? PARTNER_STATUS_LABEL_KEY_PREFIX : STATUS_LABEL_KEY_PREFIX}${status}`;
        return {
            id: listing.id,
            vertical: listing.vertical,
            name: listing.name,
            verticalLabelKey: VERTICAL_LABEL_KEYS[listing.vertical],
            statusLabelKey,
            statusTone: (status !== null && STATUS_TONES[status]) || 'neutral',
            path: buildListingHubPath({ vertical: listing.vertical, id: listing.id })
        };
    });
}

/** Input of {@link buildBusinessPageModel}. */
export interface BuildBusinessPageModelInput {
    readonly navModel: AccountNavModel;
    readonly locale: SupportedLocale;
    /** The session's effective permissions. */
    readonly permissions: readonly string[];
    /** Row-ownership answer for a live partner page. */
    readonly ownsPartner?: boolean;
    /** Admin panel base URL; `undefined` hides the link. */
    readonly adminPanelUrl: string | undefined;
    /** The owned listings across the verticals (empty when none or when the read failed). */
    readonly listings: readonly BusinessListingInput[];
    /** `failed` when a listing read failed. */
    readonly loadState?: ListingsLoadState;
}

/**
 * Builds the page: title and the applicable sections, in the spec order
 * (admin panel, Mis fichas, Para anfitriones, Contenido, Accesos de dueño).
 *
 * @param input - See {@link BuildBusinessPageModelInput}.
 * @returns The model.
 */
export function buildBusinessPageModel({
    navModel,
    locale,
    permissions,
    ownsPartner = false,
    adminPanelUrl,
    listings,
    loadState = 'ok'
}: BuildBusinessPageModelInput): BusinessPageModel {
    const { hasBusiness, hasEditorial, labelKey } = resolveBusinessTabKind({
        groups: navModel.groups,
        permissions,
        ownsPartner
    });

    const itemsOf = (groupId: string) =>
        navModel.groups.find((entry) => entry.group.id === groupId)?.items ?? [];
    const allItems = navModel.groups.flatMap((entry) => entry.items);
    const pick = (
        source: readonly AccountNavItemModel[],
        ids: readonly string[]
    ): readonly HubRow[] =>
        ids.flatMap((id) => {
            const found = source.find((entry) => entry.item.id === id);
            if (!found) return [];
            const row: HubRow = {
                id,
                labelKey: found.item.i18nKey,
                path: found.item.href,
                icon: found.item.icon
            };
            return [row];
        });

    const sections: BusinessSection[] = [];

    // 1. Panel de administración: only with ACCESS_PANEL_ADMIN.
    const admin = buildAdminPanelItem({ locale, adminPanelUrl, permissions });
    if (admin) {
        sections.push({
            id: 'admin',
            titleKey: 'account.pages.business.adminTitle',
            rows: [
                {
                    id: 'adminPanel',
                    labelKey: 'account.pages.business.adminPanel',
                    label: admin.label,
                    path: admin.href,
                    external: true,
                    icon: admin.icon
                }
            ]
        });
    }

    const rows = buildListingRows({ listings });
    const hasListings = rows.length > 0;
    const showOwnerAccess = permissions.includes(PermissionEnum.ACCESS_PANEL_ADMIN) && !hasListings;
    const ownerAccessRows = showOwnerAccess ? pick(allItems, DASHBOARD_ITEM_IDS) : [];

    // 2. Mis fichas: only for an actor with a business group or a partner page.
    // A super admin without listings gets «Accesos de dueño» instead of an empty state.
    if (hasBusiness && (hasListings || loadState === 'failed' || ownerAccessRows.length === 0)) {
        const areaRows = hasListings
            ? [...pick(allItems, DASHBOARD_ITEM_IDS), ...pick(allItems, AREA_LIST_ITEM_IDS)]
            : [];
        const emptyRows: readonly HubRow[] =
            hasListings || loadState === 'failed'
                ? []
                : [
                      {
                          id: 'publish',
                          labelKey: 'account.pages.business.publish',
                          path: ACCOUNT_PUBLISH_HUB_PATH,
                          icon: AddIcon
                      }
                  ];
        sections.push({
            id: 'listings',
            titleKey: 'account.pages.business.listingsTitle',
            listings: rows,
            loadState,
            emptyRows,
            areaRows
        });
    }

    // 3. Para anfitriones.
    const hostRows = pick(itemsOf(HOST_GROUP_ID), HOST_EXTRA_ITEM_IDS);
    if (hostRows.length > 0) {
        sections.push({
            id: 'hosts',
            titleKey: 'account.pages.business.hostsTitle',
            rows: hostRows
        });
    }

    // 4. Contenido.
    const contentRows = hasEditorial ? pick(itemsOf(EDITORIAL_GROUP_ID), CONTENT_ITEM_IDS) : [];
    if (contentRows.length > 0) {
        sections.push({
            id: 'content',
            titleKey: 'account.pages.business.contentTitle',
            rows: contentRows
        });
    }

    // 5. Accesos de dueño.
    if (ownerAccessRows.length > 0) {
        sections.push({
            id: 'ownerAccess',
            titleKey: 'account.pages.business.ownerAccessTitle',
            rows: ownerAccessRows
        });
    }

    return {
        titleKey: labelKey,
        descriptionKey:
            labelKey === 'account.tabs.content'
                ? 'account.pages.business.contentDescription'
                : 'account.pages.business.description',
        sections
    };
}
