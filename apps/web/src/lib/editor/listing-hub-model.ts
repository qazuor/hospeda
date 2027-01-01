/**
 * @file listing-hub-model.ts
 * @description Pure section model of the listing hub, shared by accommodation,
 * venue and experience (HOS-2756 section 6.6).
 *
 * The hub renders four things in a fixed order: the header card, then three
 * blocks, «Para atender», «Editar la ficha» and «Herramientas» (AC-28). This
 * module decides what each block holds so `ListingHub.astro` only renders:
 *
 * - tiles resolve through the vertical's editor registry, never through a route
 *   written here, and a tile whose section the registry does not offer (hidden
 *   by business lines, not released) is dropped, not linked;
 * - every vertical has an inbox (conversations link to an accommodation, a venue
 *   or an experience), so the messages row is shown to an owner who may open it;
 *   it carries no count because no per-listing count exists today;
 * - reviews to answer live in «Para atender» for every vertical: accommodation in
 *   the account-wide page, venue and experience in the listing's own page;
 * - decisions come from permissions, never from roles.
 *
 * @module lib/editor/listing-hub-model
 */

import type { IconProps } from '@repo/icons';
import {
    CalendarIcon,
    ChatIcon,
    DashboardIcon,
    GlobeIcon,
    MegaphoneIcon,
    QrCodeIcon,
    StarIcon
} from '@repo/icons';
import type { ComponentType } from 'react';
import type { StatusTone } from '@/components/account/ui/status-tone';
import { VERTICAL_LABEL_KEYS } from '@/lib/account/business-page';
import { canAccessPublisherArea, type PublisherArea } from '@/lib/account/publisher-access';
import { buildListingBadgePagePath } from '@/lib/badge/listing-badge';
import type { EditorCompleteness } from '@/lib/editor/editor-completeness';
import { resolveEditorHubPresentation } from '@/lib/editor/editor-hub-presentation';
import type { EditorSectionStatus } from '@/lib/editor/editor-hub-status-model';
import { resolveEditorPublicationStatus } from '@/lib/editor/editor-publication-status';
import {
    buildEditorSectionUrl,
    type EditorRegistry,
    type EditorSectionVisibility,
    getVisibleEditorSections
} from '@/lib/editor/editor-registry';
import { type EditorNavStatus, toEditorNavStatus } from '@/lib/editor/editor-route-nav-model';
import { LISTING_HUB_TILES, type ListingHubVertical } from '@/lib/editor/listing-hub-tiles';
import type { SupportedLocale } from '@/lib/i18n';
import { buildListingQrPagePath } from '@/lib/listing/listing-qr-page';
import { buildUrl } from '@/lib/urls';

/** The order the three blocks render in (AC-28). */
export const LISTING_HUB_BLOCK_ORDER = ['toAttend', 'editListing', 'tools'] as const;

/** Id of one hub block. */
export type ListingHubBlockId = (typeof LISTING_HUB_BLOCK_ORDER)[number];

/** Owner inbox page: where «Mensajes de huéspedes» leads. */
export const LISTING_HUB_INBOX_PATH = 'mi-cuenta/consultas-propietario';

/** Received reviews page, filtered to the ones still waiting for a reply. */
export const LISTING_HUB_REVIEWS_TO_ANSWER_PATH =
    'mi-cuenta/resenas-recibidas?filtro=sin-responder';

/**
 * Where the reviews of one venue or experience are answered (HOS-2707):
 * `mi-cuenta/comercio/{vertical}/{id}/resenas`, next to that listing's editor and
 * QR page. Accommodation answers them in the account-wide «Reseñas recibidas».
 */
export function buildListingReviewsPagePath({
    vertical,
    listingId
}: {
    readonly vertical: Exclude<ListingHubVertical, 'accommodation'>;
    readonly listingId: string;
}): string {
    return `mi-cuenta/comercio/${vertical}/${listingId}/resenas`;
}

/**
 * Where the owner answers the reservations of one venue (HOS-2275) or one
 * experience (HOS-1040): `mi-cuenta/comercio/{vertical}/{id}/reservas`.
 */
export function buildListingReservationsPagePath({
    vertical,
    listingId
}: {
    readonly vertical: Exclude<ListingHubVertical, 'accommodation'>;
    readonly listingId: string;
}): string {
    return `mi-cuenta/comercio/${vertical}/${listingId}/reservas`;
}

/** How one vertical's hub differs: its promotions, reservations and dashboard. */
interface ListingHubVerticalConfig {
    /**
     * Where «Promociones» leads: an account page (gated by an area), a section
     * of this listing's editor, or `null` when the vertical has none.
     */
    readonly promotions:
        | { readonly kind: 'page'; readonly path: string; readonly area: PublisherArea }
        | { readonly kind: 'section'; readonly sectionId: string }
        | null;
    /**
     * Catalog section whose presence in the registry shows the «Reservas» tool, or
     * `null` when the vertical has no reservations (HOS-2275, HOS-1040).
     */
    readonly reservationsSectionId: string | null;
    /** The area dashboard. */
    readonly dashboard: {
        readonly path: string;
        readonly area: PublisherArea;
        readonly labelKey: string;
    };
}

/** Per-vertical hub configuration. */
export const LISTING_HUB_CONFIG: Readonly<Record<ListingHubVertical, ListingHubVerticalConfig>> = {
    accommodation: {
        promotions: { kind: 'page', path: 'mi-cuenta/promociones', area: 'promotions' },
        reservationsSectionId: null,
        dashboard: {
            path: 'mi-cuenta/host-dashboard',
            area: 'host',
            labelKey: 'account.hub.tool.hostPanel'
        }
    },
    venue: {
        promotions: { kind: 'section', sectionId: 'promotions' },
        reservationsSectionId: 'reservations',
        dashboard: {
            path: 'mi-cuenta/tablero-locales',
            area: 'venue',
            labelKey: 'account.hub.tool.venueBoard'
        }
    },
    experience: {
        promotions: { kind: 'section', sectionId: 'promotions' },
        reservationsSectionId: 'departures',
        dashboard: {
            path: 'mi-cuenta/tablero-experiencias',
            area: 'experience',
            labelKey: 'account.hub.tool.experienceBoard'
        }
    }
};

/** One big row of «Para atender» or «Herramientas». */
export interface ListingHubRow {
    readonly id: string;
    readonly labelKey: string;
    readonly href: string;
    readonly icon: ComponentType<IconProps>;
}

/** One big tile of «Editar la ficha». */
export interface ListingHubTileModel {
    readonly sectionId: string;
    readonly labelKey: string;
    readonly href: string;
    readonly icon: ComponentType<IconProps>;
    /** Required-section state; absent for a section that is not measured. */
    readonly status?: EditorNavStatus;
    /** The plan lock's own line, the same one the section list shows. */
    readonly lock?: Pick<EditorSectionStatus, 'labelKey' | 'params'>;
}

/** What the hub renders. */
export interface ListingHubModel {
    readonly header: {
        readonly verticalLabelKey: string;
        readonly statusLabelKey: string;
        readonly statusTone: StatusTone;
        /** Public URL; only a published listing has one. */
        readonly publicUrl?: string;
    };
    readonly blockOrder: typeof LISTING_HUB_BLOCK_ORDER;
    readonly toAttend: {
        readonly rows: readonly ListingHubRow[];
        /** Nothing to attend: no row and no notice. */
        readonly isEmpty: boolean;
    };
    readonly editListing: {
        /**
         * The registry the full section list renders from: only the visible
         * sections, with their visibility keys already answered, so the
         * template needs no visibility map of its own.
         */
        readonly listRegistry: EditorRegistry;
        readonly tiles: readonly ListingHubTileModel[];
        /** N of «Ver todas las secciones (N)»: every visible section of the vertical. */
        readonly sectionCount: number;
    };
    readonly tools: readonly ListingHubRow[];
}

/**
 * Builds the hub model for one listing.
 *
 * @param params - The vertical, the registry and the facts the hub page loaded.
 * @returns The ordered blocks, ready to render.
 */
export function buildListingHubModel({
    vertical,
    locale,
    registry,
    entityId,
    visibilityAnswers = {},
    statuses,
    completeness,
    permissions,
    viewerOwnsListing,
    publicationStatus,
    slug,
    hasNotices
}: {
    readonly vertical: ListingHubVertical;
    readonly locale: SupportedLocale;
    readonly registry: EditorRegistry;
    readonly entityId: string;
    /** Runtime answers to the registry's visibility keys. */
    readonly visibilityAnswers?: EditorSectionVisibility;
    readonly statuses: Readonly<Record<string, EditorSectionStatus>>;
    readonly completeness?: EditorCompleteness;
    /** Effective permissions of the signed-in user. */
    readonly permissions: readonly string[];
    /**
     * The viewer owns this listing. The owner-only rows of «Para atender» (the
     * inbox) are the owner's inbox, so staff editing someone else's listing
     * must not see them. The QR tile stays: it is this listing's QR.
     */
    readonly viewerOwnsListing: boolean;
    readonly publicationStatus?: string | null;
    readonly slug?: string | null;
    /** The listing has notices or support edits to show above the rows. */
    readonly hasNotices: boolean;
}): ListingHubModel {
    const config = LISTING_HUB_CONFIG[vertical];
    const visible = getVisibleEditorSections({ registry, visibility: visibilityAnswers });
    const publication = resolveEditorPublicationStatus({
        vertical,
        locale,
        publicationStatus,
        slug
    });
    const rowStatuses = completeness
        ? resolveEditorHubPresentation({ completeness, statuses }).statuses
        : statuses;

    const tiles = LISTING_HUB_TILES[vertical].flatMap((tile): ListingHubTileModel[] => {
        const section = visible.find((entry) => entry.id === tile.sectionId);
        if (!section) return [];
        const status = toEditorNavStatus({ status: rowStatuses[section.id] });
        return [
            {
                sectionId: section.id,
                labelKey: section.labelKey,
                href: buildEditorSectionUrl({ locale, registry, entityId, section }),
                icon: tile.icon,
                ...(status === undefined ? {} : { status }),
                ...(status === 'locked' ? { lock: rowStatuses[section.id] } : {})
            }
        ];
    });

    const toAttendRows: ListingHubRow[] = [];
    if (viewerOwnsListing) {
        if (canAccessPublisherArea({ area: 'inbox', permissions })) {
            toAttendRows.push({
                id: 'ownerMessages',
                labelKey:
                    vertical === 'accommodation'
                        ? 'account.hub.messages'
                        : `listing.owner.messages.title.${vertical}`,
                href: buildUrl({ locale, path: LISTING_HUB_INBOX_PATH }),
                icon: ChatIcon
            });
        }
        // Same gate as the reviews page itself (the vertical's area; accommodation
        // uses the host area of «Reseñas recibidas»). No plan gate: reading is
        // free and the page handles the reply entitlement. No count.
        const reviewsArea = vertical === 'accommodation' ? 'host' : vertical;
        if (canAccessPublisherArea({ area: reviewsArea, permissions })) {
            const reviewsPath =
                vertical === 'accommodation'
                    ? LISTING_HUB_REVIEWS_TO_ANSWER_PATH
                    : `${buildListingReviewsPagePath({ vertical, listingId: entityId })}?filtro=sin-responder`;
            toAttendRows.push({
                id: 'reviewsToAnswer',
                labelKey: 'account.hub.reviewsToAnswer',
                href: buildUrl({ locale, path: reviewsPath }),
                icon: StarIcon
            });
        }
    }

    const tools: ListingHubRow[] = [
        {
            id: 'qr',
            labelKey: 'account.hub.tool.qr',
            href: buildUrl({
                locale,
                path: buildListingQrPagePath({ vertical, listingId: entityId })
            }),
            icon: QrCodeIcon
        },
        // HOS-3095: the «Encontranos en Hospeda» badge for the owner's website.
        // Same audience as the QR: whoever may edit the listing.
        {
            id: 'badge',
            labelKey: 'account.hub.tool.badge',
            href: buildUrl({
                locale,
                path: buildListingBadgePagePath({ vertical, listingId: entityId })
            }),
            icon: GlobeIcon
        }
    ];
    if (viewerOwnsListing && vertical !== 'accommodation') {
        // Every review, answered or not; the «Para atender» row opens the same page
        // filtered. Only the owner can answer: the reply routes answer 404 to others.
        tools.push({
            id: 'reviews',
            labelKey: 'account.hub.tool.reviews',
            href: buildUrl({
                locale,
                path: buildListingReviewsPagePath({ vertical, listingId: entityId })
            }),
            icon: StarIcon
        });
    }
    // HOS-2275: the panel is the owner's, and it exists only for a venue whose business
    // lines offer the section (the registry drops it otherwise).
    if (
        viewerOwnsListing &&
        config.reservationsSectionId !== null &&
        vertical !== 'accommodation' &&
        visible.some((entry) => entry.id === config.reservationsSectionId)
    ) {
        tools.push({
            id: 'reservations',
            labelKey: 'account.hub.tool.reservations',
            href: buildUrl({
                locale,
                path: buildListingReservationsPagePath({ vertical, listingId: entityId })
            }),
            icon: CalendarIcon
        });
    }
    const promotions = config.promotions;
    if (
        promotions?.kind === 'page' &&
        canAccessPublisherArea({ area: promotions.area, permissions })
    ) {
        tools.push({
            id: 'promotions',
            labelKey: 'account.hub.tool.promotions',
            href: buildUrl({ locale, path: promotions.path }),
            icon: MegaphoneIcon
        });
    }
    if (promotions?.kind === 'section') {
        const section = visible.find((entry) => entry.id === promotions.sectionId);
        if (section) {
            tools.push({
                id: 'promotions',
                labelKey: 'account.hub.tool.promotions',
                href: buildEditorSectionUrl({ locale, registry, entityId, section }),
                icon: MegaphoneIcon
            });
        }
    }
    if (canAccessPublisherArea({ area: config.dashboard.area, permissions })) {
        tools.push({
            id: 'dashboard',
            labelKey: config.dashboard.labelKey,
            href: buildUrl({ locale, path: config.dashboard.path }),
            icon: DashboardIcon
        });
    }

    return {
        header: {
            verticalLabelKey: VERTICAL_LABEL_KEYS[vertical],
            statusLabelKey: publication.labelKey,
            statusTone: publication.tone,
            ...(publication.href ? { publicUrl: publication.href } : {})
        },
        blockOrder: LISTING_HUB_BLOCK_ORDER,
        toAttend: {
            rows: toAttendRows,
            isEmpty: toAttendRows.length === 0 && !hasNotices
        },
        editListing: {
            listRegistry: {
                ...registry,
                sections: visible.map(({ visibilityKey: _answered, ...section }) => section)
            },
            tiles,
            sectionCount: visible.length
        },
        tools
    };
}
