/**
 * @file FilterSidebar.client.tsx
 * @description Interactive filter sidebar for listing pages. Provides checkbox, radio,
 * range, search, stepper, stars, toggle, dual-range, and select-search filter groups
 * with sort dropdown.
 *
 * On mobile (< 768px): renders a dock trigger button + full-height drawer.
 * On desktop (>= 768px): renders as a static sidebar panel.
 *
 * Navigation behavior: every state change triggers a debounced navigation (500ms)
 * via Astro View Transitions. No apply button required.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { FilterDockTrigger } from './components/FilterDockTrigger';
import { MobileDrawer } from './components/MobileDrawer';
import { SidebarPanel, type SidebarPanelProps, type SortOption } from './components/SidebarPanel';
import styles from './FilterSidebar.module.css';
import {
    applyPassthroughParams,
    buildParamsFromState,
    computeInitialCollapsed,
    filterReducer,
    groupHasActiveSelection,
    initStateFromParams
} from './filter-reducer';
import type {
    FilterGroup as FilterGroupType,
    PassthroughFilter
} from './filter-types/filter.types';
import { useFilterDebounce } from './hooks/useFilterDebounce';

// Re-export public types for consumers of this component
export type { FilterGroup } from './filter-types/filter.types';

/** Props for the FilterSidebar component. */
export interface FilterSidebarProps {
    readonly locale: SupportedLocale;
    readonly filters: readonly FilterGroupType[];
    readonly sortOptions?: readonly SortOption[];
    readonly defaultSort?: string;
    /**
     * Initial filter values passed from the server (Astro SSR) to avoid
     * the hydration flash caused by reading `window.location.search` on mount.
     * Keys match URL param names (e.g. `q`, `type`, `minPrice`, `amenities`).
     */
    readonly initialParams?: Readonly<Record<string, string>>;
    /**
     * URL filters that narrow the results but have no control in the panel
     * (HOS-3197). Each one is shown as a removable chip, counted as an active
     * filter, kept in the URL the panel builds and dropped by "clear all".
     */
    readonly passthroughFilters?: readonly PassthroughFilter[];
    /**
     * Optional callback when filters change. If omitted, the component
     * navigates by updating `window.location.search` (the default behavior
     * for Astro islands where functions cannot be serialized as props).
     */
    readonly onFiltersChange?: (params: URLSearchParams) => void;
    /**
     * Layout position of the filter panel on desktop (>=768px).
     *
     * - `'left'` (default): static panel to the left of the content grid.
     * - `'top'`: horizontal bar above the content area.
     *
     * On mobile (<768px) both variants collapse to the same dock-button +
     * left-side drawer.
     */
    readonly position?: 'left' | 'top';
    readonly className?: string;
}

// --- Main component ---

/**
 * FilterSidebar component.
 * Renders collapsible filter groups with a sort dropdown.
 * Every state change triggers a debounced navigation (500ms) via Astro View Transitions.
 *
 * Responsive behavior:
 * - Desktop (>= 768px): static panel, layout depends on `position` prop.
 * - Mobile (< 768px): floating trigger button + full-height drawer (position-agnostic).
 */
export function FilterSidebar({
    locale,
    filters,
    sortOptions,
    defaultSort = '',
    initialParams,
    passthroughFilters,
    onFiltersChange,
    position = 'left',
    className
}: FilterSidebarProps) {
    const { t, tPlural } = createTranslations(locale);
    const [isDrawerOpen, setIsDrawerOpen] = useState(false);
    const { debouncedNavigate, isPending, clearPending } = useFilterDebounce();
    const isInitialMount = useRef(true);
    const [passthrough, setPassthrough] = useState<readonly PassthroughFilter[]>(
        () => passthroughFilters ?? []
    );
    const passthroughRef = useRef(passthrough);
    passthroughRef.current = passthrough;

    const [state, dispatch] = useReducer(
        filterReducer,
        { filters, defaultSort, params: initialParams ?? {} },
        ({ filters: f, defaultSort: ds, params: p }) =>
            initStateFromParams({ filters: f, defaultSort: ds, params: p })
    );

    // Filter render order is the declaration order from the consuming page —
    // it stays stable across navigations so users build spatial memory of
    // where each filter lives. Active filters get a background tint + count
    // badge in `FilterGroup` (see CSS module) instead of floating to the top.
    const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() =>
        computeInitialCollapsed({ filters, state })
    );

    // Close drawer when viewport grows beyond mobile breakpoint
    useEffect(() => {
        const mql = window.matchMedia('(min-width: 768px)');
        const handleChange = (e: MediaQueryListEvent) => {
            if (e.matches) setIsDrawerOpen(false);
        };
        mql.addEventListener('change', handleChange);
        return () => mql.removeEventListener('change', handleChange);
    }, []);

    // Handle Astro page lifecycle events
    useEffect(() => {
        const handleBeforeSwap = () => {
            setIsDrawerOpen(false);
            clearPending();
        };
        document.addEventListener('astro:before-swap', handleBeforeSwap);
        document.addEventListener('astro:page-load', clearPending);
        return () => {
            document.removeEventListener('astro:before-swap', handleBeforeSwap);
            document.removeEventListener('astro:page-load', clearPending);
        };
    }, [clearPending]);

    // Refs to avoid stale closures in the debounce
    const onFiltersChangeRef = useRef(onFiltersChange);
    onFiltersChangeRef.current = onFiltersChange;

    const stateRef = useRef(state);
    stateRef.current = state;

    const filtersRef = useRef(filters);
    filtersRef.current = filters;

    /**
     * Auto-navigate on every state change with a 500ms debounce.
     * Skips the initial mount (state already matches the URL).
     * biome-ignore lint/correctness/useExhaustiveDependencies: `state` and `passthrough` are
     * intentionally the only dependencies — the reducer returns a new object on every change, making this
     * a correct reactive trigger. All other values accessed via refs to avoid stale closures.
     */
    useEffect(() => {
        if (isInitialMount.current) {
            isInitialMount.current = false;
            return;
        }
        debouncedNavigate(
            applyPassthroughParams({
                params: buildParamsFromState({
                    state: stateRef.current,
                    filters: filtersRef.current
                }),
                passthrough: passthroughRef.current
            }),
            onFiltersChangeRef.current
        );
    }, [state, passthrough, debouncedNavigate]);

    const handleClearAll = useCallback(() => {
        setPassthrough([]);
        dispatch({ type: 'CLEAR_ALL' });
    }, []);

    const handleRemovePassthrough = useCallback((id: string) => {
        setPassthrough((prev) => prev.filter((filter) => filter.id !== id));
    }, []);

    const handleResetGroup = useCallback(
        (groupId: string) => {
            const group = filters.find((g) => g.id === groupId);
            if (!group) return;
            if (group.type === 'search') {
                dispatch({ type: 'SET_SEARCH', value: '' });
                return;
            }
            // icon-chips with priority chips: also reset their independent
            // boolean toggle URL params (hasWifi, hasPool, ...).
            const extraToggleKeys =
                group.type === 'icon-chips' && group.priorityOptions
                    ? group.priorityOptions.map((p) => p.value)
                    : undefined;
            dispatch({ type: 'CLEAR_GROUP', groupId, extraToggleKeys });
        },
        [filters]
    );

    const toggleGroup = useCallback((groupId: string) => {
        setCollapsed((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
    }, []);

    const activeCount = useMemo(
        () => filters.filter((g) => groupHasActiveSelection(g, state)).length + passthrough.length,
        [filters, state, passthrough]
    );

    const panelProps: SidebarPanelProps = {
        filters,
        state,
        dispatch,
        collapsed,
        locale,
        t,
        tPlural,
        activeCount,
        passthrough,
        onRemovePassthrough: handleRemovePassthrough,
        isNavigating: isPending,
        sortOptions,
        onToggleGroup: toggleGroup,
        onClearAll: handleClearAll,
        onResetGroup: handleResetGroup
    };

    return (
        <div
            className={cn(
                styles.wrapper,
                position === 'left' && styles.positionLeft,
                position === 'top' && styles.positionTop,
                className
            )}
            data-position={position}
        >
            {/* Desktop sidebar — hidden on mobile via CSS */}
            <div className={cn(styles.sidebar, styles.sidebarDesktop)}>
                <SidebarPanel {...panelProps} />
            </div>

            <FilterDockTrigger
                label={t('ui.filter.openFilters', 'Filtros')}
                activeCount={activeCount}
                isOpen={isDrawerOpen}
                onOpen={() => setIsDrawerOpen(true)}
            />

            {/* Mobile drawer — focus trap, scroll lock, escape handled inside */}
            <MobileDrawer
                isOpen={isDrawerOpen}
                onClose={() => setIsDrawerOpen(false)}
                ariaLabel={t('ui.filter.title', 'Filtros')}
            >
                <SidebarPanel
                    {...panelProps}
                    drawerMode
                    onCloseDrawer={() => setIsDrawerOpen(false)}
                />
            </MobileDrawer>
        </div>
    );
}
