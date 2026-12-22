/**
 * @file SidebarPanel.tsx
 * @description Inner panel content shared by the desktop sidebar and the mobile
 * drawer of `FilterSidebar`: header (title, badge, sort, clear-all, passthrough
 * chips) and the scrollable body with the filter groups.
 */

import type { createTranslations, SupportedLocale } from '@/lib/i18n';
import styles from '../FilterSidebar.module.css';
import { groupActiveCount, groupHasActiveSelection } from '../filter-reducer';
import { FilterGroupContent } from '../filter-types/FilterGroupContent';
import type {
    FilterAction,
    FilterGroup as FilterGroupType,
    FilterState,
    PassthroughFilter
} from '../filter-types/filter.types';
import { FilterGroup } from './FilterGroup';
import { SectionHeader } from './SectionHeader';
import { SortPopover } from './SortPopover';

/** Sort option for the sort dropdown. */
export interface SortOption {
    readonly value: string;
    readonly label: string;
}

/** Props for the SidebarPanel inner layout component. */
export interface SidebarPanelProps {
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
export function SidebarPanel({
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
