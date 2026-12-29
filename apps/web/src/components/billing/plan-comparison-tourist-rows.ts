/**
 * @file plan-comparison-tourist-rows.ts
 * @description The tourist-facing comparison rows, shared by the tourist table and by the
 * «as tourist» group of the owner, venue and experience tables. A leaf module (only type
 * imports from `plan-comparison-rows.ts`) so `plan-comparison-listing-rows.ts` can use the
 * values without an import cycle.
 */

import { EntitlementKeyEnum, LimitKeyEnum } from '@repo/schemas';
import type { RowConfig } from './plan-comparison-rows';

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
    },
    {
        id: 'compareItems',
        labelKey: 'billing.comparison.row.compareItems',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_COMPARE_ITEMS },
        status: 'available'
    },
    {
        id: 'activeAlerts',
        labelKey: 'billing.comparison.row.activeAlerts',
        cell: { kind: 'limit', key: LimitKeyEnum.MAX_ACTIVE_ALERTS },
        status: 'available'
    },
    {
        id: 'vipPromotions',
        labelKey: 'billing.comparison.row.vipPromotions',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.VIP_PROMOTIONS_ACCESS },
        status: 'available'
    },
    {
        id: 'vipSupport',
        labelKey: 'billing.comparison.row.vipSupport',
        cell: { kind: 'entitlement', key: EntitlementKeyEnum.VIP_SUPPORT },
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
