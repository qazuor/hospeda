/**
 * @file plan-comparison-rows.ts
 * @description Row-model types and curated row/group configs for the plan
 * comparison table (`PlanComparisonTable.astro`). Extracted from the component
 * so the catalog-veracity data (each row's status + per-plan values) has a
 * direct unit-test surface (HOS-213) and to keep the `.astro` file within the
 * project's file-size budget.
 *
 * Every row references an i18n `labelKey` and carries a typed cell definition,
 * a `status` (`available` | `upcoming`), and an optional `noteKey`.
 *
 * Yes/no cells are DERIVED from the plan's own `entitlements` array, never from
 * the column's position (HOS-329). Positional values silently reassigned
 * themselves whenever the rendered column set changed — deactivating
 * `owner-basico` shifted every plan one slot left, so `owner-premium`
 * inherited `owner-pro`'s values and lost all of its exclusive features.
 *
 * Deriving from `plan.entitlements` also removes the whole class of drift this
 * table kept suffering: a tier added or re-priced in `plans.config.ts`, or an
 * entitlement granted to a new tier, is reflected here with no edit at all. A
 * hand-maintained per-slug table would instead render every uncurated tier as
 * a wall of "not included".
 */

import type { IconProps } from '@repo/icons';
import { EntitlementKeyEnum, LimitKeyEnum } from '@repo/schemas';
import type { ComponentType } from 'react';
import { isUnlimitedLimit } from './plan-card-delta';
import { buildCatalogComparisonGroup } from './plan-comparison-catalog-rows';
export type YesNo = 'yes' | 'no';

export interface LimitCell {
    readonly kind: 'limit';
    /** Strongly-typed limit key — reads the real value from plan.limits. */
    readonly key: LimitKeyEnum;
}
export interface EntitlementCell {
    readonly kind: 'entitlement';
    /**
     * The entitlement that makes this row a "yes". Resolved against the plan's
     * own `entitlements` array, so the cell is correct for any tier — including
     * tiers that did not exist when this row was written.
     */
    readonly key: EntitlementKeyEnum;
    /**
     * HOS-3121: when the plan lacks the entitlement but the loaded catalog sells it through a
     * priced add-on (`PlanCellSource.addonEntitlements`), the cell reads «con complemento»
     * (`'addon'`) instead of «no incluido». Absent or `false` keeps the plain yes/no.
     */
    readonly addonOffered?: boolean | undefined;
}
/**
 * A row included in NO plan — an announced feature with no grant anywhere yet.
 *
 * There is deliberately no `all-yes` counterpart. Every row that IS included
 * somewhere must name the entitlement that includes it, so the cell stays
 * truthful for tiers nobody curated. A hardcoded "included everywhere" is the
 * exact shape that let this table promise `tourist-free` a feature the API
 * gates (HOS-329) — an all-no mistake under-sells, an all-yes mistake
 * over-promises.
 */
export interface AllNoCell {
    readonly kind: 'all-no';
}

export type RowCellDef = LimitCell | EntitlementCell | AllNoCell;
export type CellRendered = YesNo | 'addon' | 'unlimited' | number;

/** A business line that owns a generated row, as returned by `@repo/schemas`. */
export interface LineMark {
    /** Internal business-line value (`venue.owner.businessLines.<value>.label`). */
    readonly value: string;
    /** Public URL slug of the business line's collection. */
    readonly urlSlug: string;
}

export interface RowConfig {
    readonly id: string;
    readonly labelKey: string;
    readonly cell: RowCellDef;
    readonly status: 'available' | 'upcoming';
    readonly noteKey?: string | undefined;
    /** Decorative icon; generated rows carry it, curated rows use the shared map. */
    readonly icon?: ComponentType<IconProps> | undefined;
    /** Business lines that own the row's section; absent on common rows. */
    readonly lineMarks?: readonly LineMark[] | undefined;
    /**
     * HOS-2258: the row is omitted while no rendered plan column grants it.
     * Lets a catalog trait ship before any plan includes it without the table
     * advertising a feature nobody can buy; the row appears on its own once a
     * plan grants the key.
     */
    readonly hideUntilGranted?: boolean | undefined;
}

export interface GroupConfig {
    readonly id: string;
    readonly rows: readonly RowConfig[];
    /**
     * HOS-2398: the group lists benefits the plan INHERITS from Tourist VIP, so
     * an inheriting plan's cells resolve against the sellable Tourist VIP plan
     * (see `resolveGroupCellSource`), never against the plan's own rows.
     */
    readonly resolvesAgainstTouristVip?: boolean | undefined;
}

// ---------------------------------------------------------------------------
// Tourist rows (reused by owner's asTourist group)
// ---------------------------------------------------------------------------

export const TOURIST_EXPERIENCE_ROWS: readonly RowConfig[] = [
    {
        id: 'favorites',
        labelKey: 'billing.comparison.row.favorites',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_FAVORITES },
        status: 'available'
    },
    {
        id: 'collections',
        labelKey: 'billing.comparison.row.collections',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_COLLECTIONS },
        status: 'available'
    },
    {
        id: 'reviews',
        labelKey: 'billing.comparison.row.reviews',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.READ_REVIEWS },
        status: 'available'
    },
    {
        id: 'recommendations',
        labelKey: 'billing.comparison.row.recommendations',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.CAN_VIEW_RECOMMENDATIONS },
        status: 'available'
    },
    {
        id: 'compare',
        labelKey: 'billing.comparison.row.compare',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.CAN_COMPARE_ACCOMMODATIONS },
        status: 'available'
    },
    {
        id: 'searchHistory',
        labelKey: 'billing.comparison.row.searchHistory',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_SEARCH_HISTORY_ENTRIES },
        status: 'available'
    },
    {
        id: 'alertsOffers',
        labelKey: 'billing.comparison.row.alertsOffers',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.PRICE_ALERTS },
        status: 'available'
    }
];

export const TOURIST_AI_ROWS: readonly RowConfig[] = [
    {
        id: 'aiSearch',
        labelKey: 'billing.comparison.row.aiSearch',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_AI_SEARCH_PER_MONTH },
        status: 'available',
        noteKey: 'billing.comparison.note.aiSearch'
    },
    {
        id: 'aiChat',
        labelKey: 'billing.comparison.row.aiChat',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_AI_CHAT_CONSUMER_PER_MONTH },
        status: 'available',
        noteKey: 'billing.comparison.note.aiChatTourist'
    }
];

/**
 * The tourist-facing rows as they appear in the owner table's "as tourist"
 * group. They are reused VERBATIM from the tourist table.
 *
 * An owner plan does not own these benefits: it inherits them from Tourist VIP
 * at runtime (`resolveTouristVipInheritance`). So the `asTourist` group carries
 * `resolvesAgainstTouristVip`, and an inheriting plan's cells are resolved
 * against the sellable Tourist VIP plan (HOS-2398). Resolving them against the
 * owner plan's own rows only worked while every owner plan carried a copy of
 * the tourist set, which the HOS-2398 catalog cleanup removes.
 *
 * `limit` cells pass through unchanged, so the quotas shown are the VIP plan's.
 */
export const OWNER_AS_TOURIST_ROWS: readonly RowConfig[] = [
    ...TOURIST_EXPERIENCE_ROWS,
    ...TOURIST_AI_ROWS
];

// ---------------------------------------------------------------------------
// Owner-specific rows
// ---------------------------------------------------------------------------

export const OWNER_ROWS: readonly RowConfig[] = [
    {
        id: 'publish',
        labelKey: 'billing.comparison.row.publish',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_ACCOMMODATIONS },
        status: 'available'
    },
    {
        id: 'photos',
        labelKey: 'billing.comparison.row.photos',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_PHOTOS_PER_ACCOMMODATION },
        status: 'available'
    },
    {
        id: 'editInfo',
        labelKey: 'billing.comparison.row.editInfo',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.EDIT_ACCOMMODATION_INFO },
        status: 'available'
    },
    {
        id: 'respondReviews',
        labelKey: 'billing.comparison.row.respondReviews',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.RESPOND_REVIEWS },
        status: 'upcoming'
    },
    {
        id: 'basicStats',
        labelKey: 'billing.comparison.row.basicStats',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.VIEW_BASIC_STATS },
        status: 'available'
    },
    {
        id: 'advancedStats',
        labelKey: 'billing.comparison.row.advancedStats',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.VIEW_ADVANCED_STATS },
        status: 'available'
    },
    {
        id: 'calendar',
        labelKey: 'billing.comparison.row.calendar',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.CAN_USE_CALENDAR },
        status: 'available'
    },
    {
        id: 'calendarSync',
        labelKey: 'billing.comparison.row.calendarSync',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.CAN_SYNC_EXTERNAL_CALENDAR },
        status: 'available'
    },
    {
        id: 'richDescription',
        labelKey: 'billing.comparison.row.richDescription',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.CAN_USE_RICH_DESCRIPTION },
        status: 'available'
    },
    {
        id: 'video',
        labelKey: 'billing.comparison.row.video',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.CAN_EMBED_VIDEO },
        status: 'available'
    },
    {
        id: 'ownVideo',
        labelKey: 'billing.comparison.row.ownVideo',
        cell: {
            kind: 'entitlement',
            key: EntitlementKeyEnum.CAN_UPLOAD_ACCOMMODATION_VIDEO,
            addonOffered: true
        },
        status: 'available'
    },
    {
        id: 'promotions',
        labelKey: 'billing.comparison.row.promotions',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_ACTIVE_PROMOTIONS },
        status: 'available'
    },
    {
        id: 'prioritySupport',
        labelKey: 'billing.comparison.row.prioritySupport',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.PRIORITY_SUPPORT },
        status: 'upcoming'
    },
    {
        id: 'featured',
        labelKey: 'billing.comparison.row.featured',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.FEATURED_LISTING },
        status: 'available',
        // FEATURED_LISTING is granted two ways (SPEC-309 OQ-3): plan-wide, and
        // per-accommodation via the visibility-boost addon, which ANY tier can
        // buy. Without this note a básico host reads a flat "not included" here
        // while /funcionalidades offers them the same feature as an addon.
        noteKey: 'billing.comparison.note.featuredAddon'
    },
    {
        id: 'branding',
        labelKey: 'billing.comparison.row.branding',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.CUSTOM_BRANDING },
        status: 'upcoming'
    },
    {
        id: 'verificationBadge',
        labelKey: 'billing.comparison.row.verificationBadge',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.HAS_VERIFICATION_BADGE },
        status: 'available'
    }
];

export const OWNER_AI_ROWS: readonly RowConfig[] = [
    {
        id: 'aiTextImprove',
        labelKey: 'billing.comparison.row.aiTextImprove',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_AI_TEXT_IMPROVE_PER_MONTH },
        status: 'available'
    },
    {
        id: 'aiTranslate',
        labelKey: 'billing.comparison.row.aiTranslate',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_AI_TRANSLATE_PER_MONTH },
        status: 'available'
    },
    {
        id: 'aiImport',
        labelKey: 'billing.comparison.row.aiImport',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_AI_ACCOMMODATION_IMPORT_PER_MONTH },
        status: 'available'
    },
    {
        id: 'aiChatOwner',
        labelKey: 'billing.comparison.row.aiChatOwner',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_AI_CHAT_PER_MONTH },
        status: 'available',
        noteKey: 'billing.comparison.note.aiChatOwner'
    },
    {
        id: 'aiSupport',
        labelKey: 'billing.comparison.row.aiSupport',
        cell: { kind: 'all-no' },
        status: 'upcoming',
        noteKey: 'billing.comparison.note.aiSupportAddon'
    }
];

// ---------------------------------------------------------------------------
// Venue and experience rows (HOS-1032)
// ---------------------------------------------------------------------------
//
// The two verticals get their own rows rather than reusing the owner ones,
// because they grant entirely different keys: `EDIT_VENUE_INFO` is not
// `EDIT_ACCOMMODATION_INFO`, and a row asking for the accommodation key would
// render every venue or experience tier as "not included". They are also kept apart from
// EACH OTHER — `venue` and `experience` are separate product domains and
// no surface may group them under a shared "Comercio" (HOS-941 R-3).
//
// Every cell names a real key off `plans.config.ts`, so a tier the owner
// activates later (or a key added to a plan's entitlements)
// is reflected with no edit here — the same property that keeps the owner and
// tourist tables honest.

/** What a venue tier lets its owner publish and maintain. */
export const VENUE_LISTING_ROWS: readonly RowConfig[] = [
    {
        id: 'maxVenues',
        labelKey: 'billing.comparison.row.maxVenues',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_VENUES },
        status: 'available'
    },
    {
        id: 'publishVenue',
        labelKey: 'billing.comparison.row.publishVenue',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.PUBLISH_VENUE },
        status: 'available'
    },
    {
        id: 'editVenueInfo',
        labelKey: 'billing.comparison.row.editVenueInfo',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.EDIT_VENUE_INFO },
        status: 'available'
    },
    {
        id: 'basicStats',
        labelKey: 'billing.comparison.row.basicStats',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.VIEW_BASIC_STATS },
        status: 'available'
    }
];

/** What an experience tier lets its provider publish and maintain. */
export const EXPERIENCE_LISTING_ROWS: readonly RowConfig[] = [
    {
        id: 'maxExperiences',
        labelKey: 'billing.comparison.row.maxExperiences',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_EXPERIENCES },
        status: 'available'
    },
    {
        id: 'publishExperience',
        labelKey: 'billing.comparison.row.publishExperience',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.PUBLISH_EXPERIENCE },
        status: 'available'
    },
    {
        id: 'editExperienceInfo',
        labelKey: 'billing.comparison.row.editExperienceInfo',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.EDIT_EXPERIENCE_INFO },
        status: 'available'
    },
    {
        id: 'basicStats',
        labelKey: 'billing.comparison.row.basicStats',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.VIEW_BASIC_STATS },
        status: 'available'
    }
];

/** What the dearer experience tiers add for the visitor who books the outing. */
export const EXPERIENCE_SERVICE_ROWS: readonly RowConfig[] = [
    {
        id: 'experienceCertificate',
        labelKey: 'billing.comparison.row.experienceCertificate',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.ISSUE_EXPERIENCE_CERTIFICATE },
        status: 'available'
    }
];

/**
 * The rows both verticals share, differing only in which AI-chat cap they read.
 *
 * A function rather than two hand-written copies: the PDF row is identical and
 * the chat row differs by exactly one key, so writing them out twice is two
 * things to keep in step for one line of real difference.
 *
 * @param params.aiChatLimitKey - The vertical's own monthly AI-chat cap key.
 * @param params.ownVideoKey - The vertical's own-MP4 upload entitlement key.
 * @returns The shared rows, bound to that vertical's cap.
 */
function listingExtrasRows({
    aiChatLimitKey,
    ownVideoKey
}: {
    readonly aiChatLimitKey: LimitKeyEnum;
    /** The vertical's own-MP4 upload key (HOS-3121). */
    readonly ownVideoKey: EntitlementKeyEnum;
}): readonly RowConfig[] {
    return [
        {
            id: 'ownVideo',
            labelKey: 'billing.comparison.row.ownVideo',
            cell: { kind: 'entitlement', key: ownVideoKey, addonOffered: true },
            status: 'available'
        },
        {
            id: 'listingPdf',
            labelKey: 'billing.comparison.row.listingPdf',
            cell: { kind: 'entitlement', key: EntitlementKeyEnum.DOWNLOAD_LISTING_PDF },
            status: 'available'
        },
        {
            id: 'aiChatListing',
            labelKey: 'billing.comparison.row.aiChatListing',
            cell: { kind: 'limit', key: aiChatLimitKey },
            status: 'available'
        }
    ];
}

export const VENUE_GROUPS: readonly GroupConfig[] = [
    { id: 'venueListing', rows: VENUE_LISTING_ROWS },
    buildCatalogComparisonGroup({ vertical: 'venue' }),
    {
        id: 'listingExtras',
        rows: listingExtrasRows({
            aiChatLimitKey: LimitKeyEnum.MAX_AI_CHAT_VENUE_PER_MONTH,
            ownVideoKey: EntitlementKeyEnum.CAN_UPLOAD_VENUE_VIDEO
        })
    }
];

export const EXPERIENCE_GROUPS: readonly GroupConfig[] = [
    { id: 'experienceListing', rows: EXPERIENCE_LISTING_ROWS },
    buildCatalogComparisonGroup({ vertical: 'experience' }),
    { id: 'experienceService', rows: EXPERIENCE_SERVICE_ROWS },
    {
        id: 'listingExtras',
        rows: listingExtrasRows({
            aiChatLimitKey: LimitKeyEnum.MAX_AI_CHAT_EXPERIENCE_PER_MONTH,
            ownVideoKey: EntitlementKeyEnum.CAN_UPLOAD_EXPERIENCE_VIDEO
        })
    }
];

/**
 * Minimum plan shape needed to resolve a cell. `PublicPlanData` satisfies it
 * structurally, so tests can build fixtures without the full API payload.
 */
export interface PlanCellSource {
    readonly slug: string;
    readonly limits: Readonly<Record<string, number>>;
    /** Entitlement keys the plan grants, as plain strings. */
    readonly entitlements: readonly string[];
    /** Whether the plan inherits Tourist VIP at runtime (HOS-2398). */
    readonly inheritsTouristVip?: boolean | undefined;
    /**
     * Entitlement keys the catalog sells through a priced add-on in the plan's vertical
     * (HOS-3121). Read from the public plan catalog, never from a map in code.
     */
    readonly addonEntitlements?: readonly string[] | undefined;
}

/**
 * Resolve one row cell for one plan column.
 *
 * Every cell is resolved from the plan's OWN data — its entitlements or its
 * limits — never from the column's position, so the rendered column set (which
 * tiers are active, and in what order) cannot change which value a plan gets
 * (HOS-329).
 *
 * @param cell - The row's typed cell definition.
 * @param plan - The plan rendered in this column.
 * @returns The value to render: `'yes' | 'no' | 'unlimited' | number`.
 */
export function resolveCell({
    cell,
    plan
}: {
    readonly cell: RowCellDef;
    readonly plan: PlanCellSource;
}): CellRendered {
    switch (cell.kind) {
        case 'limit': {
            const val = plan.limits[cell.key];
            if (typeof val !== 'number') return 'no';
            return isUnlimitedLimit({ value: val }) ? 'unlimited' : val;
        }
        case 'entitlement':
            if (plan.entitlements.includes(cell.key)) return 'yes';
            return cell.addonOffered === true && plan.addonEntitlements?.includes(cell.key)
                ? 'addon'
                : 'no';
        case 'all-no':
            return 'no';
    }
}

/**
 * Resolve a whole row: one rendered value per plan column, in render order.
 *
 * @param cell - The row's typed cell definition.
 * @param plans - The plan columns actually rendered, in display order.
 * @returns One rendered value per column, positionally aligned with `plans`.
 */
export function resolveRowCells({
    cell,
    plans
}: {
    readonly cell: RowCellDef;
    readonly plans: readonly PlanCellSource[];
}): readonly CellRendered[] {
    return plans.map((plan) => resolveCell({ cell, plan }));
}

export const TOURIST_GROUPS: readonly GroupConfig[] = [
    { id: 'experience', rows: TOURIST_EXPERIENCE_ROWS },
    { id: 'ai', rows: TOURIST_AI_ROWS }
];

export const OWNER_GROUPS: readonly GroupConfig[] = [
    { id: 'asTourist', rows: OWNER_AS_TOURIST_ROWS, resolvesAgainstTouristVip: true },
    { id: 'asOwner', rows: OWNER_ROWS },
    { id: 'aiBusiness', rows: OWNER_AI_ROWS }
];
