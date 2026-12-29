import {
    type ColumnDef,
    flexRender,
    getCoreRowModel,
    type SortingState,
    useReactTable
} from '@tanstack/react-table';
import type { ReactNode } from 'react';
import { useCallback, useMemo } from 'react';
import { useTranslations } from '@/hooks/use-translations';
import { cn } from '@/lib/utils';
import {
    BadgeCell,
    BooleanCell,
    CompoundCell,
    DateCell,
    EntityCell,
    GalleryCell,
    ImageCell,
    LinkCell,
    ListCell,
    NumberCell,
    PriceCell,
    StringCell,
    TimeAgoCell,
    WidgetCell
} from './cells';
import { DataTableBody, isPresent, StaleDataNotice } from './DataTableBody';
import { DataTablePagination } from './DataTablePagination';

export type DataTableSort = ReadonlyArray<{
    readonly id: string;
    readonly desc: boolean;
}>;

export enum BadgeColor {
    // Semantic colors
    DEFAULT = 'default',
    PRIMARY = 'primary',
    SECONDARY = 'secondary',
    SUCCESS = 'success',
    WARNING = 'warning',
    ERROR = 'error',

    // Specific colors
    BLUE = 'blue',
    RED = 'red',
    GREEN = 'green',
    YELLOW = 'yellow',
    PURPLE = 'purple',
    PINK = 'pink',
    INDIGO = 'indigo',
    CYAN = 'cyan',
    TEAL = 'teal',
    ORANGE = 'orange',
    GRAY = 'gray',
    SLATE = 'slate'
}

export enum ColumnType {
    STRING = 'string',
    NUMBER = 'number',
    DATE = 'date',
    TIME_AGO = 'timeAgo',
    BOOLEAN = 'boolean',
    BADGE = 'badge',
    LINK = 'link',
    ENTITY = 'entity',
    LIST = 'list',
    WIDGET = 'widget',
    PRICE = 'price',
    COMPOUND = 'compound',
    IMAGE = 'image',
    GALLERY = 'gallery'
}

export enum EntityType {
    ACCOMMODATION = 'accommodation',
    DESTINATION = 'destination',
    EVENT = 'event',
    EVENT_LOCATION = 'event-location',
    EVENT_ORGANIZER = 'event-organizer',
    POST = 'post',
    USER = 'user',
    SPONSOR = 'sponsor',
    SPONSORSHIP = 'sponsorship',
    ATTRACTION = 'attraction',
    POINT_OF_INTEREST = 'point-of-interest',
    FEATURE = 'feature',
    AMENITY = 'amenity',
    TAG = 'tag',
    HOST_TRADE = 'host-trade',
    VENUE = 'venue',
    EXPERIENCE = 'experience',
    PARTNER = 'partner'
}

export type EntityOption = {
    readonly entityType: EntityType;
    readonly color?: BadgeColor;
};

export enum CompoundLayout {
    HORIZONTAL = 'horizontal',
    VERTICAL = 'vertical'
}

export enum ListOrientation {
    ROW = 'row',
    COLUMN = 'column'
}

export type CompoundColumnConfig = {
    readonly id: string;
    readonly accessorKey: string;
    readonly columnType?: ColumnType;
    readonly badgeOptions?: readonly BadgeOption[];
    readonly entityOptions?: EntityOption;
};

export type CompoundOption = {
    readonly columns: readonly CompoundColumnConfig[];
    readonly layout: CompoundLayout;
    readonly separator?: string;
};

export type WidgetRenderer<TData> = (row: TData) => ReactNode;

export type BadgeOption = {
    readonly value: string;
    readonly label: string;
    readonly color: BadgeColor;
};

export type LinkHandler<TData> = (row: TData) => void;

export type DataTableColumn<TData> = {
    readonly id: string;
    readonly header: ReactNode;
    readonly accessorKey?: keyof TData & string;
    readonly cell?: (ctx: { readonly row: TData }) => ReactNode;
    readonly enableSorting?: boolean;
    readonly enableHiding?: boolean;
    readonly startVisibleOnTable?: boolean; // Controls initial visibility in table view (default: true)
    readonly startVisibleOnGrid?: boolean; // Controls initial visibility in grid view (default: true)
    readonly columnType?: ColumnType;
    readonly align?: 'left' | 'right' | 'center';
    readonly badgeOptions?: readonly BadgeOption[];
    readonly linkHandler?: LinkHandler<TData>;
    readonly entityOptions?: EntityOption;
    readonly listSeparator?: string;
    readonly listOrientation?: ListOrientation;
    readonly widgetRenderer?: WidgetRenderer<TData>;
    readonly compoundOptions?: CompoundOption;
};

export type DataTableProps<TData> = {
    readonly columns: ReadonlyArray<DataTableColumn<TData>>;
    readonly data: ReadonlyArray<TData>;
    readonly total: number;
    readonly rowId: (row: TData) => string;
    readonly loading?: boolean;
    /**
     * Whether the rows are the previous ones, kept while the requested ones load
     * (HOS-3934). They are dimmed, marked busy and inert; the headers and the
     * pagination stay usable and keep the focus.
     */
    readonly stale?: boolean;

    readonly page: number;
    readonly pageSize: number;
    readonly onPageChange: (page: number) => void;
    readonly onPageSizeChange: (pageSize: number) => void;
    /** Sizes the rows-per-page selector offers; defaults to `[10, 20, 30, 50]`. */
    readonly pageSizeOptions?: readonly number[];

    readonly sort?: DataTableSort;
    /**
     * Asks the server for another order. Leave it out when the endpoint does not
     * sort: every header is then plain text.
     */
    readonly onSortChange?: (sort: DataTableSort) => void;

    readonly columnVisibility: Record<string, boolean>;
    readonly onColumnVisibilityChange: (visibility: Record<string, boolean>) => void;

    /**
     * When provided, the row whose id matches this value will receive a subtle
     * highlight (used by the peek drawer to visually indicate the selected row).
     * Optional — when absent, all rows render with their default styles.
     */
    readonly highlightedRowId?: string;

    /**
     * The error of the last load, if it failed. Without data the table shows it
     * in place of the rows; with data it keeps the rows and adds a notice.
     */
    readonly error?: unknown;
    /** Loads the list again. Without it, the error states offer no retry. */
    readonly onRetry?: () => void;
    /**
     * Whether a filter or a search is narrowing the list. Leave it out when the
     * screen cannot tell: the empty table then uses a text that fits both cases.
     */
    readonly hasActiveFilters?: boolean;
    /** Removes the filters and the search. */
    readonly onClearFilters?: () => void;
};

/**
 * DataTable is a thin wrapper over TanStack Table providing a stable public API.
 * Migrate the internals freely without affecting consumers.
 */
/**
 * Renders a table cell based on the column type configuration.
 * Exported for use in other components like GridCard.
 */
export function renderCellByType<TData>(
    column: DataTableColumn<TData>,
    value: unknown,
    row: TData
): ReactNode {
    // If custom cell renderer is provided, use it
    if (column.cell) {
        return column.cell({ row });
    }

    // Render based on column type
    switch (column.columnType) {
        case ColumnType.STRING:
            return <StringCell value={value} />;
        case ColumnType.NUMBER:
            return <NumberCell value={value} />;
        case ColumnType.BOOLEAN:
            return <BooleanCell value={value} />;
        case ColumnType.BADGE:
            return (
                <BadgeCell
                    value={value}
                    options={column.badgeOptions}
                />
            );
        case ColumnType.LINK:
            return (
                <LinkCell
                    value={value}
                    row={row}
                    linkHandler={column.linkHandler}
                />
            );
        case ColumnType.DATE:
            return <DateCell value={value} />;
        case ColumnType.TIME_AGO:
            return <TimeAgoCell value={value} />;
        case ColumnType.ENTITY:
            return (
                <EntityCell
                    value={value}
                    row={row}
                    linkHandler={column.linkHandler}
                    entityOptions={column.entityOptions}
                />
            );
        case ColumnType.LIST:
            return (
                <ListCell
                    value={value}
                    separator={column.listSeparator}
                    orientation={column.listOrientation}
                />
            );
        case ColumnType.WIDGET:
            return (
                <WidgetCell
                    row={row}
                    widgetRenderer={column.widgetRenderer}
                />
            );
        case ColumnType.PRICE:
            return <PriceCell value={value} />;
        case ColumnType.COMPOUND:
            return (
                <CompoundCell
                    row={row}
                    compoundOptions={column.compoundOptions}
                />
            );
        case ColumnType.IMAGE:
            return <ImageCell value={value} />;
        case ColumnType.GALLERY:
            return <GalleryCell value={value} />;
        default:
            // Fallback to string rendering
            return <StringCell value={value} />;
    }
}

export const DataTable = <TData,>({
    columns,
    data,
    total,
    rowId,
    loading = false,
    stale = false,
    page,
    pageSize,
    onPageChange,
    onPageSizeChange,
    pageSizeOptions,
    sort,
    onSortChange,
    columnVisibility,
    onColumnVisibilityChange,
    highlightedRowId,
    error,
    onRetry,
    hasActiveFilters,
    onClearFilters
}: DataTableProps<TData>) => {
    const { t } = useTranslations();

    const internalColumns: ColumnDef<TData>[] = useMemo(
        () =>
            columns.map((col) => {
                // Use accessorFn for dot-notation keys to avoid TanStack Table warnings
                const hasDotNotation = col.accessorKey?.includes('.');

                return {
                    id: col.id,
                    ...(hasDotNotation
                        ? {
                              accessorFn: (row: TData) => {
                                  const keys = col.accessorKey?.split('.') ?? [];
                                  let value: unknown = row;
                                  for (const key of keys) {
                                      if (value && typeof value === 'object' && key in value) {
                                          value = (value as Record<string, unknown>)[key];
                                      } else {
                                          return undefined;
                                      }
                                  }
                                  return value;
                              }
                          }
                        : { accessorKey: col.accessorKey }),
                    header: () => col.header,
                    cell: (info) => renderCellByType(col, info.getValue(), info.row.original),
                    enableSorting: col.enableSorting ?? true,
                    enableHiding: col.enableHiding ?? true
                };
            }),
        [columns]
    );

    const sortingState: SortingState = useMemo(
        () =>
            (sort ?? []).map((s) => ({
                id: s.id,
                desc: s.desc
            })),
        [sort]
    );

    const handleSortingChange = useCallback(
        (updater: SortingState | ((old: SortingState) => SortingState)) => {
            const next = typeof updater === 'function' ? updater(sortingState) : updater;
            onSortChange?.(next.map((s) => ({ id: s.id, desc: s.desc })));
        },
        [sortingState, onSortChange]
    );

    const handleColumnVisibilityChange = useCallback(
        (
            updater:
                | Record<string, boolean>
                | ((old: Record<string, boolean>) => Record<string, boolean>)
        ) => {
            const next = typeof updater === 'function' ? updater(columnVisibility) : updater;
            onColumnVisibilityChange(next as Record<string, boolean>);
        },
        [columnVisibility, onColumnVisibilityChange]
    );

    const memoizedData = useMemo(() => data as TData[], [data]);

    const alignClassById = useMemo(() => {
        const map: Record<string, string> = {};
        for (const col of columns) {
            if (col.align === 'right') map[col.id] = 'text-right';
            else if (col.align === 'center') map[col.id] = 'text-center';
        }
        return map;
    }, [columns]);

    const table = useReactTable<TData>({
        data: memoizedData,
        columns: internalColumns,
        getCoreRowModel: getCoreRowModel(),
        manualSorting: true,
        enableSorting: Boolean(onSortChange),
        onSortingChange: handleSortingChange,
        state: {
            sorting: sortingState,
            columnVisibility
        },
        onColumnVisibilityChange: handleColumnVisibilityChange
    });

    const pageCount = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));

    return (
        <div className="space-y-3">
            {data.length > 0 && isPresent(error) && <StaleDataNotice onRetry={onRetry} />}

            {/* The wrapper provides the horizontal scroll affordance; the
                table forces its natural max-content width below `lg` so all
                columns remain visible by scrolling instead of being
                silently truncated (SPEC-135 F-021). */}
            <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full min-w-max table-auto text-left text-sm lg:min-w-0">
                    <thead className="bg-muted text-foreground">
                        {table.getHeaderGroups().map((hg) => (
                            <tr key={hg.id}>
                                {hg.headers.map((header) => {
                                    const canSort = header.column.getCanSort();
                                    const sorting = header.column.getIsSorted();
                                    return (
                                        <th
                                            key={header.id}
                                            scope="col"
                                            className={cn(
                                                'select-none px-3 py-2 font-medium',
                                                alignClassById[header.column.id]
                                            )}
                                        >
                                            {canSort ? (
                                                <button
                                                    type="button"
                                                    className={cn(
                                                        'inline-flex items-center gap-1 underline-offset-4 hover:underline'
                                                    )}
                                                    onClick={header.column.getToggleSortingHandler()}
                                                    aria-label={t('ui.accessibility.sortColumn')}
                                                >
                                                    {flexRender(
                                                        header.column.columnDef.header,
                                                        header.getContext()
                                                    )}
                                                    <span className="text-xs">
                                                        {sorting === 'asc'
                                                            ? '▲'
                                                            : sorting === 'desc'
                                                              ? '▼'
                                                              : ''}
                                                    </span>
                                                </button>
                                            ) : (
                                                flexRender(
                                                    header.column.columnDef.header,
                                                    header.getContext()
                                                )
                                            )}
                                        </th>
                                    );
                                })}
                            </tr>
                        ))}
                    </thead>
                    <DataTableBody
                        rows={table.getRowModel().rows}
                        rowId={rowId}
                        columnCount={columns.length}
                        alignClassById={alignClassById}
                        highlightedRowId={highlightedRowId}
                        loading={loading}
                        stale={stale}
                        error={error}
                        onRetry={onRetry}
                        hasActiveFilters={hasActiveFilters}
                        onClearFilters={onClearFilters}
                    />
                </table>
            </div>

            <DataTablePagination
                total={total}
                visibleRows={data.length}
                page={page}
                pageSize={pageSize}
                pageCount={pageCount}
                onPageChange={onPageChange}
                onPageSizeChange={onPageSizeChange}
                pageSizeOptions={pageSizeOptions}
            />
        </div>
    );
};
