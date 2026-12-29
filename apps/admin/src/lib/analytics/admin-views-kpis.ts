/**
 * @file admin-views-kpis.ts
 *
 * Builds the per-entity-type KPI list of the admin platform-views dashboard
 * card from `GET /api/v1/admin/views/summary` rows (HOS-1188).
 *
 * One KPI per `TRACKABLE_ENTITY_TYPES` member, zero-filled when the API omits
 * the type. Shared by the `admin.views.summary` data source and by the
 * `ViewsWidget` admin variant, which previously each carried their own
 * three-type copy and so hid venues, experiences and partners.
 */

import { trans } from '@repo/i18n';
import type { TrackableEntityType } from '@repo/schemas';
import { VIEW_ENTITY_LABEL_KEYS, VIEW_ENTITY_TYPES } from './views-entity-types';

/** One summary row as returned by the API. */
export interface AdminViewsSummaryRow {
    readonly entityType: TrackableEntityType;
    readonly unique: number;
    readonly total: number;
}

/** KPI tile of the admin views card. `value` = total, `extra.unique` = unique. */
export interface AdminViewsKpi {
    readonly key: string;
    readonly label: { readonly es: string; readonly en: string; readonly pt: string };
    readonly value: number;
    readonly accent: string;
    readonly icon: string;
    readonly extra: { readonly unique: number };
}

interface KpiPresentation {
    readonly accent: string;
    readonly icon: string;
}

/**
 * Non-textual presentation per type; `Record<TrackableEntityType, ...>` forces a
 * new schema type to be added here. Visible copy is NOT held here: labels come
 * from `@repo/i18n` through {@link VIEW_ENTITY_LABEL_KEYS}, shared with the
 * `/plataforma/metricas/vistas` page.
 */
const KPI_PRESENTATION = {
    ACCOMMODATION: { accent: 'river', icon: 'buildings' },
    POST: { accent: 'success', icon: 'article' },
    EVENT: { accent: 'warning', icon: 'calendar' },
    VENUE: { accent: 'terracotta', icon: 'buildings' },
    EXPERIENCE: { accent: 'forest', icon: 'calendar' },
    PARTNER: { accent: 'accent', icon: 'buildings' }
} as const satisfies Record<TrackableEntityType, KpiPresentation>;

/** Translated label of one entity type in the three supported locales. */
function buildKpiLabel(entityType: TrackableEntityType): AdminViewsKpi['label'] {
    const key = VIEW_ENTITY_LABEL_KEYS[entityType] as keyof typeof trans.es;
    return { es: trans.es[key], en: trans.en[key], pt: trans.pt[key] };
}

/**
 * Maps summary rows to one KPI per trackable entity type, zero-filling gaps.
 *
 * @param params - RO-RO input.
 * @param params.items - Rows from the summary endpoint (may omit types).
 * @returns KPIs in `TRACKABLE_ENTITY_TYPES` order.
 */
export function buildAdminViewKpis({
    items
}: {
    readonly items: readonly AdminViewsSummaryRow[];
}): AdminViewsKpi[] {
    const byType = new Map(items.map((item) => [item.entityType, item]));
    return VIEW_ENTITY_TYPES.map((entityType) => {
        const stat = byType.get(entityType);
        const presentation = KPI_PRESENTATION[entityType];
        return {
            key: entityType,
            label: buildKpiLabel(entityType),
            value: stat?.total ?? 0,
            accent: presentation.accent,
            icon: presentation.icon,
            extra: { unique: stat?.unique ?? 0 }
        };
    });
}
