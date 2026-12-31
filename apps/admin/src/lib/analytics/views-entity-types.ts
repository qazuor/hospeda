/**
 * @file views-entity-types.ts
 *
 * Per-entity-type presentation metadata for the admin views analytics page
 * (`/plataforma/metricas/vistas`).
 *
 * The LIST of entity types is NOT declared here: it is re-exported from
 * `@repo/schemas` (`TRACKABLE_ENTITY_TYPES`), the single source of truth shared
 * with the API and the service layer. Only presentation (label keys, chart
 * colour, admin detail-endpoint segment) lives here, keyed by
 * `TrackableEntityType` through `Record<...>` so adding a trackable type to the
 * schema fails the admin typecheck until it is given a label (HOS-1188).
 */

import { TRACKABLE_ENTITY_TYPES, type TrackableEntityType } from '@repo/schemas';

/** Every entity type the views analytics page renders, in display order. */
export const VIEW_ENTITY_TYPES: readonly TrackableEntityType[] = TRACKABLE_ENTITY_TYPES;

/** Translation keys (es/en/pt via `@repo/i18n`) for each type's label. */
export const VIEW_ENTITY_LABEL_KEYS = {
    ACCOMMODATION: 'admin-pages.analytics.views.labelAccommodation',
    POST: 'admin-pages.analytics.views.labelPost',
    EVENT: 'admin-pages.analytics.views.labelEvent',
    VENUE: 'admin-pages.analytics.views.labelVenue',
    EXPERIENCE: 'admin-pages.analytics.views.labelExperience',
    PARTNER: 'admin-pages.analytics.views.labelPartner'
} as const satisfies Record<TrackableEntityType, string>;

/** Translation keys for the daily-series chart legend/tooltip. */
export const VIEW_ENTITY_CHART_LABEL_KEYS = {
    ACCOMMODATION: 'admin-pages.analytics.views.chart.accommodation',
    POST: 'admin-pages.analytics.views.chart.post',
    EVENT: 'admin-pages.analytics.views.chart.event',
    VENUE: 'admin-pages.analytics.views.chart.venue',
    EXPERIENCE: 'admin-pages.analytics.views.chart.experience',
    PARTNER: 'admin-pages.analytics.views.chart.partner'
} as const satisfies Record<TrackableEntityType, string>;

/** Line colour per type in the daily-series chart. */
export const VIEW_ENTITY_CHART_COLORS = {
    ACCOMMODATION: '#2563eb',
    POST: '#16a34a',
    EVENT: '#d97706',
    VENUE: '#dc2626',
    EXPERIENCE: '#9333ea',
    PARTNER: '#0891b2'
} as const satisfies Record<TrackableEntityType, string>;

/** Admin API collection segment used to resolve an entity's display name. */
export const VIEW_ENTITY_ADMIN_SEGMENTS = {
    ACCOMMODATION: 'accommodations',
    POST: 'posts',
    EVENT: 'events',
    VENUE: 'venues',
    EXPERIENCE: 'experiences',
    PARTNER: 'partners'
} as const satisfies Record<TrackableEntityType, string>;

/**
 * Builds a zeroed row keyed by every trackable type (used to pivot the daily series).
 *
 * @returns An object with one `0` per entity type.
 */
export function createZeroedViewCounts(): Record<TrackableEntityType, number> {
    return Object.fromEntries(VIEW_ENTITY_TYPES.map((type) => [type, 0])) as Record<
        TrackableEntityType,
        number
    >;
}
