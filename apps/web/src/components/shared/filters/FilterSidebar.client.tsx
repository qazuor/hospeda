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
import { FilterGroup } from './components/FilterGroup';
import { MobileDrawer } from './components/MobileDrawer';
import { SectionHeader } from './components/SectionHeader';
import { SortPopover } from './components/SortPopover';
import styles from './FilterSidebar.module.css';
import {
    applyPassthroughParams,
    buildParamsFromState,
    computeInitialCollapsed,
    filterReducer,
    groupActiveCount,
    groupHasActiveSelection,
    initStateFromParams
} from './filter-reducer';
import { FilterGroupContent } from './filter-types/FilterGroupContent';
import type {
    FilterAction,
    FilterGroup as FilterGroupType,
    FilterState,
    PassthroughFilter
} from './filter-types/filter.types';
import { useFilterDebounce } from './hooks/useFilterDebounce';

// Re-export public types for consumers of this component
export type { FilterGroup } from './filter-types/filter.types';

/** Sort option for the sort dropdown. */
interface SortOption {
    readonly value: string;
    readonly label: string;
}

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

// --- SidebarPanel sub-component ---

/** Props for the SidebarPanel inner layout component. */
interface SidebarPanelProps {
    readonly filters: readonly FilterGroupType[];
    readonly state: FilterState;
    readonly dispatch: React.Dispatch<FilterAction>;
    readonly collapsed: Record<string, boolean>;
    readonly locale: SupportedLocale;
    readonly t: ReturnType<typeof createTranslations>['t'];
    readonly tPlural: ReturnType<typeof createTranslations>['tPlural'];
    readonly activeCount: number;
    readonly passthrough: readonly PassthroughFilter[];
    readonly onRemovePassthrough: (id: string) => void;
    readonly isNavigating: boolean;
    readonly sortOptions?: readonly SortOption[];
    readonly onToggleGroup: (groupId: string) => void;
    readonly onClearAll: () => void;
    readonly onResetGroup: (groupId: string) => void;
    readonly drawerMode?: boolean;
    readonly onCloseDrawer?: () => void;
}

/**
 * Inner panel content shared between desktop sidebar and mobile drawer.
 * Renders the header (title, badge, sort, clear-all) and the scrollable body
 * with inline toggle filters and collapsible filter groups.
 */
function SidebarPanel({
    filters,
    state,
    dispatch,
    collapsed,
    locale,
    t,
    tPlural,
    activeCount,
    passthrough,
    onRemovePassthrough,
    isNavigating,
    sortOptions,
    onToggleGroup,
    onClearAll,
    onResetGroup,
    drawerMode = false,
    onCloseDrawer
}: SidebarPanelProps) {
    // When the consuming page declares section-headers, switch to a strict
    // declaration-order render so each filter group lands under its intended
    // section. Otherwise keep the legacy "inline toggles up top, collapsibles
    // below" layout so events / posts (which don't use sections) don't move.
    const useSectionedLayout = filters.some((g) => g.type === 'section-header');
    const inlineFilters = useSectionedLayout ? [] : filters.filter((g) => g.type === 'toggle');
    const collapsibleFilters = useSectionedLayout
        ? []
        : filters.filter((g) => g.type !== 'toggle' && g.type !== 'section-header');

    /** Helper: render a single filter group as inline (toggles) or
     * collapsible (everything else). Used by the sectioned layout to dispatch
     * by type without duplicating the JSX in two places. */
    const renderEntry = (group: (typeof filters)[number]) => {
        if (group.type === 'section-header') {
            return (
                <SectionHeader
                    key={group.id}
                    label={group.label}
                    icon={group.icon}
                    locale={locale}
                />
            );
        }
        if (group.type === 'toggle') {
            const hasActive = groupHasActiveSelection(group, state);
            return (
                <div
                    key={group.id}
                    className={styles.inlineFilter}
                >
                    <FilterGroupContent
                        group={group}
                        state={state}
                        dispatch={dispatch}
                        locale={locale}
                    />
                    {hasActive && (
                        <button
                            type="button"
                            className={styles.groupReset}
                            onClick={() => onResetGroup(group.id)}
                            aria-label={`${t('ui.filter.reset', 'Limpiar')} ${group.label}`}
                        >
                            ×
                        </button>
                    )}
                </div>
            );
        }
        const hasActive = groupHasActiveSelection(group, state);
        const activeCount = groupActiveCount(group, state);
        return (
            <FilterGroup
                key={group.id}
                id={group.id}
                label={group.label}
                locale={locale}
                collapsed={!!collapsed[group.id]}
                hasActive={hasActive}
                activeCount={activeCount}
                onToggle={() => onToggleGroup(group.id)}
                onReset={() => onResetGroup(group.id)}
            >
                <FilterGroupContent
                    group={group}
                    state={state}
                    dispatch={dispatch}
                    onSearchChange={(v: string) => dispatch({ type: 'SET_SEARCH', value: v })}
                    locale={locale}
                />
            </FilterGroup>
        );
    };

    return (
        <>
            <div className={styles.sidebarHeader}>
                <div className={styles.headerTop}>
                    <h2 className={styles.title}>
                        {t('ui.filter.title', 'Filtros')}
                        {activeCount > 0 && (
                            <span
                                className={styles.titleBadge}
                                role="img"
                                aria-label={tPlural('ui.filter.activeCount', activeCount)}
                            >
                                {activeCount}
                            </span>
                        )}
                        {isNavigating && (
                            <span
                                className={styles.loadingIndicator}
                                aria-hidden="true"
                            />
                        )}
                    </h2>
                    <div className={styles.headerActions}>
                        {sortOptions && sortOptions.length > 0 && (
                            <SortPopover
                                options={sortOptions}
                                value={state.sort}
                                onChange={(v) => dispatch({ type: 'SET_SORT', value: v })}
                                locale={locale}
                                inDrawer={drawerMode}
                            />
                        )}
                        {activeCount > 0 && (
                            <button
                                type="button"
                                className={styles.clearAllBtn}
                                onClick={onClearAll}
                            >
                                {t('ui.filter.clearAll', 'Limpiar filtros')}
                            </button>
                        )}
                        {drawerMode && (
                            <button
                                type="button"
                                className={styles.drawerClose}
                                onClick={onCloseDrawer}
                                aria-label={t('ui.filter.closeFilters', 'Cerrar filtros')}
                            >
                                &times;
                            </button>
                        )}
                    </div>
                </div>
                {passthrough.length > 0 && (
                    <ul
                        className={styles.passthroughList}
                        aria-label={t('ui.filter.title', 'Filtros')}
                    >
                        {passthrough.map((filter) => (
                            <li
                                key={filter.id}
                                className={styles.passthroughChip}
                            >
                                <span>{filter.label}</span>
                                <button
                                    type="button"
                                    className={styles.passthroughRemove}
                                    onClick={() => onRemovePassthrough(filter.id)}
                                    aria-label={`${t('ui.filter.remove', 'Quitar filtro')}: ${filter.label}`}
                                >
                                    &times;
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            <div className={styles.sidebarBody}>
                {useSectionedLayout ? (
                    // Sectioned layout: declaration order is preserved so
                    // headers, inline toggles and collapsibles interleave
                    // exactly as the consuming page declared them.
                    filters.map(renderEntry)
                ) : (
                    <>
                        {/* Legacy layout: inline toggles up top, collapsibles below */}
                        {inlineFilters.map((group) => {
                            const hasActive = groupHasActiveSelection(group, state);
                            return (
                                <div
                                    key={group.id}
                                    className={styles.inlineFilter}
                                >
                                    <FilterGroupContent
                                        group={group}
                                        state={state}
                                        dispatch={dispatch}
                                        locale={locale}
                                    />
                                    {hasActive && (
                                        <button
                                            type="button"
                                            className={styles.groupReset}
                                            onClick={() => onResetGroup(group.id)}
                                            aria-label={`${t('ui.filter.reset', 'Limpiar')} ${group.label}`}
                                        >
                                            ×
                                        </button>
                                    )}
                                </div>
                            );
                        })}
                        {collapsibleFilters.map((group) => {
                            const hasActive = groupHasActiveSelection(group, state);
                            const activeCount = groupActiveCount(group, state);
                            return (
                                <FilterGroup
                                    key={group.id}
                                    id={group.id}
                                    label={group.label}
                                    locale={locale}
                                    collapsed={!!collapsed[group.id]}
                                    hasActive={hasActive}
                                    activeCount={activeCount}
                                    onToggle={() => onToggleGroup(group.id)}
                                    onReset={() => onResetGroup(group.id)}
                                >
                                    <FilterGroupContent
                                        group={group}
                                        state={state}
                                        dispatch={dispatch}
                                        onSearchChange={(v: string) =>
                                            dispatch({ type: 'SET_SEARCH', value: v })
                                        }
                                        locale={locale}
                                    />
                                </FilterGroup>
                            );
                        })}
                    </>
                )}
            </div>
        </>
    );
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
