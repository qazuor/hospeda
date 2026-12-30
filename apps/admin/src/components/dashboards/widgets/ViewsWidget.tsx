/**
 * ViewsWidget — Dashboard card with the platform view counts (SPEC-197 T-015).
 *
 * Renders one row per trackable entity type (unique + total views) from
 * `GET /api/v1/admin/views/summary`, with a {@link WindowToggle}.
 *
 * Each instance keeps its OWN `useState<TimeWindow>('30d')`. The window is part
 * of the `useQuery` key, so `7d` and `30d` are cached independently and changing
 * the toggle re-fetches with the new `?window=` param.
 *
 * @module ViewsWidget
 * @see apps/admin/src/lib/dashboard-sources/admin.ts — `admin.views.summary` resolver
 */

import type { TrackableEntityType } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { I18nLabel } from '@/config/ia/primitives';
import { resolveLabel } from '@/config/ia/primitives';
import type { Widget } from '@/config/ia/schema';
import { useDashboardResolver } from '@/contexts/dashboard-resolver-context';
import { useTranslations } from '@/hooks/use-translations';
import { buildAdminViewKpis } from '@/lib/analytics/admin-views-kpis';
import { VIEW_ENTITY_LABEL_KEYS } from '@/lib/analytics/views-entity-types';
import { fetchApi } from '@/lib/api/client';
import { type TimeWindow, WindowToggle } from '../../views/WindowToggle';
import {
    WidgetCard,
    WidgetEmptyBody,
    WidgetErrorBody,
    WidgetSkeletonBody,
    WidgetUnavailableBody
} from './widget-states';

// ============================================================================
// DATA SHAPES (from resolvers)
// ============================================================================

/**
 * KPI tile in the admin summary card.
 * `value` = total views; `extra.unique` = unique views.
 */
export interface AdminViewKpi {
    readonly key: string;
    readonly label: I18nLabel;
    readonly value: number;
    readonly accent: string;
    readonly icon: string;
    readonly extra: { readonly unique: number };
}

/**
 * Admin resolver payload shape.
 * One KPI tile per trackable entity type with window label.
 */
export interface AdminViewsData {
    readonly kpis: ReadonlyArray<AdminViewKpi>;
    readonly window: TimeWindow;
}

// ============================================================================
// CONFIG SHAPE
// ============================================================================

/**
 * Views-widget-specific config fields expected inside `widget.config`.
 */
export interface ViewsWidgetConfig {
    /** Source ID passed to the resolver registry. */
    readonly source?: string;
    /** Optional accent palette name for the card header chip. */
    readonly accent?: string;
    /** Optional icon name for the card header chip. */
    readonly icon?: string;
    /** Card-specific empty-state text. */
    readonly emptyText?: string;
    /** Card-specific empty-state description. */
    readonly emptyDescription?: string;
    /** Card-specific error-state text. */
    readonly errorText?: string;
    /** Card-specific error-state description. */
    readonly errorDescription?: string;
}

// ============================================================================
// PROPS
// ============================================================================

/** Props for the ViewsWidget renderer (RO-RO pattern). */
export interface ViewsWidgetProps {
    /**
     * Full widget definition from the IA config.
     * The renderer reads `widget.config.source`, `widget.scope` and `widget.label`.
     */
    readonly widget: Widget;
}

// ============================================================================
// ADMIN SUMMARY ROWS (one row per entity type)
// ============================================================================

/**
 * Renders the platform-wide views summary.
 * One row per trackable entity type, each showing unique + total.
 */
function AdminViewsSummary({ kpis }: { readonly kpis: ReadonlyArray<AdminViewKpi> }) {
    const { t } = useTranslations();
    const uniqueLabel = t('admin-pages.analytics.views.labelUnique').toLowerCase();
    const totalLabel = t('admin-pages.analytics.views.labelTotal').toLowerCase();
    return (
        <ul
            className="divide-y divide-border"
            data-testid="views-admin-summary"
        >
            {kpis.map((kpi) => (
                <li
                    key={kpi.key}
                    className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0"
                    data-testid="views-admin-row"
                >
                    <p className="font-medium text-foreground text-sm">
                        {t(VIEW_ENTITY_LABEL_KEYS[kpi.key as TrackableEntityType])}
                    </p>
                    <div className="flex shrink-0 items-center gap-3 text-muted-foreground text-xs tabular-nums">
                        <span data-testid="views-unique">
                            {kpi.extra.unique} {uniqueLabel}
                        </span>
                        <span data-testid="views-total">
                            {kpi.value} {totalLabel}
                        </span>
                    </div>
                </li>
            ))}
        </ul>
    );
}

// ============================================================================
// FETCH HELPERS (window-parameterized)
// ============================================================================

/** Response shape from GET /api/v1/admin/views/summary. */
interface RawAdminViewsSummaryResponse {
    readonly success: boolean;
    readonly data?: ReadonlyArray<{
        readonly entityType: TrackableEntityType;
        readonly unique: number;
        readonly total: number;
    }>;
}

/**
 * Fetches admin platform views summary for the given window.
 *
 * @param window - Time window to fetch.
 * @returns AdminViewsData payload.
 */
async function fetchAdminViewsSummary(window: TimeWindow): Promise<AdminViewsData> {
    const result = await fetchApi<RawAdminViewsSummaryResponse>({
        path: `/api/v1/admin/views/summary?window=${window}`
    });
    const items = result.data.data ?? [];

    const kpis = buildAdminViewKpis({ items });

    return { kpis, window };
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

/**
 * ViewsWidget — config-driven views statistics widget.
 *
 * Renders view counts per entity type (unique + total) with an independent
 * WindowToggle. Changing the window re-fetches the endpoint with `?window=`.
 *
 * @example
 * ```tsx
 * <ViewsWidget widget={widget} />
 * ```
 */
export function ViewsWidget({ widget }: ViewsWidgetProps) {
    const config = (widget.config ?? {}) as ViewsWidgetConfig;
    const sourceId = config.source ?? '';

    // Independent window state per widget instance.
    const [currentWindow, setCurrentWindow] = useState<TimeWindow>('30d');

    // resolveForScope is still needed for the `found` check (source registration guard).
    const { resolveForScope } = useDashboardResolver();
    const { found, options } = resolveForScope(sourceId, widget.scope);

    // Build a window-aware query key so TanStack Query caches 7d/30d independently.
    // Key: ['dashboard', sourceId, role, scope, userId?, window].
    const baseKey = options.queryKey as readonly unknown[];
    const windowAwareKey = [...baseKey, currentWindow];

    const { data, isLoading, error, refetch } = useQuery({
        queryKey: windowAwareKey,
        // Replaces the resolver's hardcoded ?window=30d with the selected window.
        queryFn: () => fetchAdminViewsSummary(currentWindow),
        enabled: found,
        staleTime: 60_000
    });

    const displayLabel = resolveLabel({ label: widget.label });

    const windowToggle = (
        <WindowToggle
            value={currentWindow}
            onChange={setCurrentWindow}
            disabled={isLoading}
        />
    );

    // -- Unavailable (source not registered) ---------------------------------
    if (!found) {
        return (
            <WidgetCard
                label={displayLabel}
                variant="list"
                dataTestId="views-widget"
                accent={config.accent}
                icon={config.icon}
            >
                <WidgetUnavailableBody variant="list" />
            </WidgetCard>
        );
    }

    // -- Loading -------------------------------------------------------------
    if (isLoading) {
        return (
            <WidgetCard
                label={displayLabel}
                variant="list"
                dataTestId="views-widget"
                accent={config.accent}
                icon={config.icon}
                headerExtra={windowToggle}
            >
                <WidgetSkeletonBody variant="list" />
            </WidgetCard>
        );
    }

    // -- Error ---------------------------------------------------------------
    if (error) {
        return (
            <WidgetCard
                label={displayLabel}
                variant="list"
                dataTestId="views-widget"
                accent={config.accent}
                icon={config.icon}
                headerExtra={windowToggle}
            >
                <WidgetErrorBody
                    variant="list"
                    onRetry={() => void refetch()}
                    text={config.errorText}
                    description={config.errorDescription}
                />
            </WidgetCard>
        );
    }

    // -- Empty (no data in this period) --------------------------------------
    if (!data || data.kpis.length === 0) {
        return (
            <WidgetCard
                label={displayLabel}
                variant="list"
                dataTestId="views-widget"
                accent={config.accent}
                icon={config.icon}
                headerExtra={windowToggle}
            >
                <WidgetEmptyBody
                    variant="list"
                    text={config.emptyText ?? 'Sin vistas en este período.'}
                    description={config.emptyDescription}
                    icon={config.icon}
                />
            </WidgetCard>
        );
    }

    // -- Data ----------------------------------------------------------------
    return (
        <WidgetCard
            label={displayLabel}
            variant="list"
            dataTestId="views-widget"
            accent={config.accent}
            icon={config.icon}
            headerExtra={windowToggle}
        >
            <AdminViewsSummary kpis={data.kpis} />
        </WidgetCard>
    );
}
