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

import type { TrackableEntityType } from '@repo/schemas';
import { VIEW_ENTITY_TYPES } from './views-entity-types';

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
    readonly label: { readonly es: string; readonly en: string; readonly pt: string };
    readonly accent: string;
    readonly icon: string;
}

/** Presentation per type; `Record<TrackableEntityType, ...>` forces a new schema type to be added here. */
const KPI_PRESENTATION = {
    ACCOMMODATION: {
        label: { es: 'Alojamientos', en: 'Accommodations', pt: 'Acomodações' },
        accent: 'river',
        icon: 'buildings'
    },
    POST: {
        label: { es: 'Posts', en: 'Posts', pt: 'Posts' },
        accent: 'success',
        icon: 'article'
    },
    EVENT: {
        label: { es: 'Eventos', en: 'Events', pt: 'Eventos' },
        accent: 'warning',
        icon: 'calendar'
    },
    VENUE: {
        label: { es: 'Comer y salir', en: 'Food & nightlife', pt: 'Comer e sair' },
        accent: 'terracotta',
        icon: 'buildings'
    },
    EXPERIENCE: {
        label: { es: 'Experiencias', en: 'Experiences', pt: 'Experiências' },
        accent: 'forest',
        icon: 'calendar'
    },
    PARTNER: {
        label: { es: 'Partners', en: 'Partners', pt: 'Partners' },
        accent: 'accent',
        icon: 'buildings'
    }
} as const satisfies Record<TrackableEntityType, KpiPresentation>;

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
            label: presentation.label,
            value: stat?.total ?? 0,
            accent: presentation.accent,
            icon: presentation.icon,
            extra: { unique: stat?.unique ?? 0 }
        };
    });
}

/**
 * Spanish label for a KPI key, falling back to the raw key.
 *
 * @param key - Entity type key of a KPI.
 */
export function getAdminViewKpiLabelEs({ key }: { readonly key: string }): string {
    return key in KPI_PRESENTATION ? KPI_PRESENTATION[key as TrackableEntityType].label.es : key;
}
