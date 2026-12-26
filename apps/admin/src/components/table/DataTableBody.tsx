import { flexRender, type Row } from '@tanstack/react-table';
import type { ReactNode } from 'react';
import { isDeletedRow } from '@/components/entity-list/DeletedRowBadge';
import { EmptyState } from '@/components/feedback/EmptyState';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import { cn } from '@/lib/utils';

/** Whether there is an error. TanStack Query reports `null` when there is none. */
export function isPresent(error: unknown): boolean {
    return error !== undefined && error !== null;
}

/** Props for {@link StaleDataNotice}. */
export interface StaleDataNoticeProps {
    readonly onRetry?: () => void;
}

/** Strip above a table that still shows old rows because the last refresh failed. */
export function StaleDataNotice({ onRetry }: StaleDataNoticeProps) {
    const { t } = useTranslations();

    return (
        <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-sm"
        >
            <span>{t('admin-common.listStates.staleError')}</span>
            {onRetry && (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onRetry}
                >
                    {t('admin-common.listStates.retry')}
                </Button>
            )}
        </div>
    );
}

/** Props for {@link DataTableBody}. */
export interface DataTableBodyProps<TData> {
    readonly rows: readonly Row<TData>[];
    readonly rowId: (row: TData) => string;
    readonly columnCount: number;
    /** Alignment class of each column, by column id. */
    readonly alignClassById: Readonly<Record<string, string>>;
    readonly highlightedRowId?: string;
    readonly loading: boolean;
    /** Whether the rows are the previous ones, kept while the requested ones load. */
    readonly stale?: boolean;
    readonly error?: unknown;
    readonly onRetry?: () => void;
    readonly hasActiveFilters?: boolean;
    readonly onClearFilters?: () => void;
}

/**
 * Body of the `DataTable`: the rows or, when there are none, the reason, in
 * this order: still loading, failed, nothing for these filters, nothing yet.
 */
export function DataTableBody<TData>({
    rows,
    rowId,
    columnCount,
    alignClassById,
    highlightedRowId,
    loading,
    stale = false,
    error,
    onRetry,
    hasActiveFilters,
    onClearFilters
}: DataTableBodyProps<TData>) {
    const { t } = useTranslations();

    if (rows.length > 0) {
        return (
            <tbody
                aria-busy={stale || undefined}
                inert={stale}
                className={cn('transition-opacity', stale && 'opacity-60')}
            >
                {rows.map((row) => {
                    const id = rowId(row.original);
                    const isHighlighted = highlightedRowId !== undefined && id === highlightedRowId;
                    return (
                        <tr
                            key={id}
                            className={cn(
                                'border-t',
                                isHighlighted && 'bg-primary/5',
                                isDeletedRow(row.original) && 'bg-muted/50 text-muted-foreground'
                            )}
                        >
                            {row.getVisibleCells().map((cell) => (
                                <td
                                    key={cell.id}
                                    className={cn('px-3 py-2', alignClassById[cell.column.id])}
                                >
                                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                </td>
                            ))}
                        </tr>
                    );
                })}
            </tbody>
        );
    }

    const renderReason = (): ReactNode => {
        if (loading) return t('ui.loading.text');
        if (isPresent(error)) {
            return (
                <QueryErrorState
                    error={error}
                    onRetry={onRetry}
                    title={t('admin-common.listStates.loadErrorTitle')}
                />
            );
        }
        if (hasActiveFilters) {
            return (
                <EmptyState
                    message={t('admin-common.listStates.noFilterResults')}
                    action={
                        onClearFilters && (
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={onClearFilters}
                            >
                                {t('admin-common.listStates.clearFilters')}
                            </Button>
                        )
                    }
                />
            );
        }
        // Undefined means the screen did not say whether it is filtering.
        return (
            <EmptyState
                message={
                    hasActiveFilters === undefined
                        ? t('ui.errors.noRecordsFound')
                        : t('admin-common.listStates.empty')
                }
            />
        );
    };

    return (
        <tbody>
            <tr>
                <td
                    className={loading ? 'px-3 py-4' : 'px-3 py-6'}
                    colSpan={columnCount}
                >
                    {renderReason()}
                </td>
            </tr>
        </tbody>
    );
}
