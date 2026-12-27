import { GridCard, GridEmptyState } from '@/components/grid';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { DataTable, type DataTableColumn, type DataTableSort } from '@/components/table/DataTable';
import { isPresent, StaleDataNotice } from '@/components/table/DataTableBody';
import { useTranslations } from '@/hooks/use-translations';
import { cn } from '@/lib/utils';
import type { GridCardRenderProps, ViewConfig } from './types';

/**
 * Static Tailwind grid column class map.
 * Dynamic class construction (e.g. \`grid-cols-${n}\`) does not work because
 * Tailwind purges classes it cannot find in source at build time.
 */
const gridColsMap: Readonly<Record<number, string>> = {
    1: 'grid-cols-1',
    2: 'grid-cols-2',
    3: 'grid-cols-3',
    4: 'grid-cols-4',
    5: 'grid-cols-5',
    6: 'grid-cols-6'
} as const;

/**
 * Returns static Tailwind grid-cols classes for mobile, tablet, and desktop breakpoints.
 */
const getGridColsClass = ({
    mobile,
    tablet,
    desktop
}: {
    readonly mobile: number;
    readonly tablet: number;
    readonly desktop: number;
}): string => {
    const mobileClass = gridColsMap[mobile] ?? 'grid-cols-1';
    const tabletClass = gridColsMap[tablet] ?? 'grid-cols-2';
    const desktopClass = gridColsMap[desktop] ?? 'grid-cols-3';
    return `${mobileClass} md:${tabletClass} lg:${desktopClass}`;
};

/** Props for {@link EntityListResults}. */
export interface EntityListResultsProps<TRow extends { id: string }> {
    readonly view: 'table' | 'grid';
    readonly rows: readonly TRow[];
    readonly total: number;
    readonly columns: readonly DataTableColumn<TRow>[];
    readonly loading: boolean;
    /**
     * Whether the rows are the previous ones, kept while the requested ones load
     * (HOS-3934). They are dimmed, marked busy and inert; the headers and the
     * pagination stay usable and keep the focus.
     */
    readonly stale?: boolean;
    /** The error of the query; `null` when there is none. */
    readonly error: unknown;
    readonly onRetry: () => void;
    /** Whether a filter or a search is narrowing the list. */
    readonly hasActiveFilters: boolean;
    /** Clears the filters and the search. */
    readonly onClearFilters: () => void;
    readonly page: number;
    readonly pageSize: number;
    readonly onPageChange: (page: number) => void;
    readonly onPageSizeChange: (pageSize: number) => void;
    /** Sizes the rows-per-page selector offers; defaults to `[10, 20, 30, 50]`. */
    readonly pageSizeOptions?: readonly number[];
    readonly sort: DataTableSort;
    readonly onSortChange: (sort: DataTableSort) => void;
    /** Visible columns of the current view, by column id. */
    readonly columnVisibility: Record<string, boolean>;
    readonly onColumnVisibilityChange: (visibility: Record<string, boolean>) => void;
    /** Layout of the grid. */
    readonly gridConfig?: Omit<NonNullable<ViewConfig['gridConfig']>, 'renderCard'>;
    /** Card of the entity, when it does not use the generic one. */
    readonly renderCard?: (props: GridCardRenderProps<TRow>) => React.ReactNode;
    readonly onPeek: (row: TRow) => void;
    readonly onEdit: (row: TRow) => void;
    readonly highlightedRowId?: string;
}

/**
 * Results of an entity list, as a table or a grid. Without rows, both say why:
 * still loading, failed, nothing for these filters, nothing yet.
 */
export function EntityListResults<TRow extends { id: string }>({
    view,
    rows,
    total,
    columns,
    loading,
    stale = false,
    error,
    onRetry,
    hasActiveFilters,
    onClearFilters,
    page,
    pageSize,
    onPageChange,
    onPageSizeChange,
    pageSizeOptions,
    sort,
    onSortChange,
    columnVisibility,
    onColumnVisibilityChange,
    gridConfig,
    renderCard,
    onPeek,
    onEdit,
    highlightedRowId
}: EntityListResultsProps<TRow>) {
    const { t } = useTranslations();

    if (view === 'table') {
        return (
            <DataTable<TRow>
                columns={columns}
                data={rows}
                total={total}
                rowId={(row) => row.id}
                loading={loading}
                stale={stale}
                error={error}
                onRetry={onRetry}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={onClearFilters}
                page={page}
                pageSize={pageSize}
                onPageChange={onPageChange}
                onPageSizeChange={onPageSizeChange}
                pageSizeOptions={pageSizeOptions}
                sort={sort}
                onSortChange={onSortChange}
                columnVisibility={columnVisibility}
                onColumnVisibilityChange={onColumnVisibilityChange}
                highlightedRowId={highlightedRowId}
            />
        );
    }

    const renderReason = () => {
        if (loading) {
            return (
                <div className="col-span-full text-muted-foreground text-sm">
                    {t('ui.loading.text')}
                </div>
            );
        }
        if (isPresent(error)) {
            return (
                <div className="col-span-full">
                    <QueryErrorState
                        error={error}
                        onRetry={onRetry}
                        title={t('admin-common.listStates.loadErrorTitle')}
                    />
                </div>
            );
        }
        return (
            <GridEmptyState
                hasActiveFilters={hasActiveFilters}
                onClearFilters={onClearFilters}
            />
        );
    };

    const visibleColumns = Object.keys(columnVisibility).filter((id) => columnVisibility[id]);

    const renderRow = (row: TRow) =>
        renderCard ? (
            renderCard({
                row,
                onPeek,
                onEdit,
                // No list wires a delete from the card yet.
                onDelete: () => undefined
            })
        ) : (
            <GridCard<TRow>
                key={row.id}
                item={row}
                columns={columns}
                visibleColumns={visibleColumns}
                maxFields={gridConfig?.maxFields || 10}
                onPeek={onPeek}
                onEdit={onEdit}
            />
        );

    return (
        <div className="space-y-4">
            {rows.length > 0 && isPresent(error) && <StaleDataNotice onRetry={onRetry} />}
            <div
                aria-busy={stale || undefined}
                inert={stale}
                className={cn(
                    'grid gap-4 transition-opacity',
                    getGridColsClass({
                        mobile: gridConfig?.columns.mobile ?? 1,
                        tablet: gridConfig?.columns.tablet ?? 2,
                        desktop: gridConfig?.columns.desktop ?? 3
                    }),
                    stale && 'opacity-60'
                )}
            >
                {rows.length > 0 ? rows.map(renderRow) : renderReason()}
            </div>
        </div>
    );
}
