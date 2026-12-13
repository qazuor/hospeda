import { type ColumnDef, flexRender, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import type { PaginationData } from '../types';

/** Props of {@link IntegrationsTable}. */
export type IntegrationsTableProps<TRow> = {
    readonly rows: readonly TRow[];
    readonly columns: ColumnDef<TRow>[];
    /** Stable id of a row, used as the React key. */
    readonly getRowId: (row: TRow) => string;
    readonly testId: string;
    /** Server-side pagination; when absent no pager is shown. */
    readonly pagination?: PaginationData;
    readonly onPageChange?: (page: number) => void;
};

/**
 * Plain TanStack Table renderer shared by the integrations lists. Sorting and
 * paging are server-side, so only the core row model is enabled.
 */
export function IntegrationsTable<TRow>({
    rows,
    columns,
    getRowId,
    testId,
    pagination,
    onPageChange
}: IntegrationsTableProps<TRow>) {
    const { t } = useTranslations();
    const table = useReactTable({
        data: rows as TRow[],
        columns,
        getRowId,
        getCoreRowModel: getCoreRowModel(),
        manualPagination: true
    });

    return (
        <div className="space-y-3">
            <div className="overflow-x-auto">
                <table
                    className="w-full border-collapse text-left text-sm"
                    data-testid={testId}
                >
                    <thead>
                        {table.getHeaderGroups().map((group) => (
                            <tr
                                key={group.id}
                                className="border-b"
                            >
                                {group.headers.map((header) => (
                                    <th
                                        key={header.id}
                                        scope="col"
                                        className="p-2 font-medium"
                                    >
                                        {flexRender(
                                            header.column.columnDef.header,
                                            header.getContext()
                                        )}
                                    </th>
                                ))}
                            </tr>
                        ))}
                    </thead>
                    <tbody>
                        {table.getRowModel().rows.map((row) => (
                            <tr
                                key={row.id}
                                data-testid={`${testId}-row`}
                                className="border-b align-top"
                            >
                                {row.getVisibleCells().map((cell) => (
                                    <td
                                        key={cell.id}
                                        className="p-2"
                                    >
                                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                    </td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {pagination && onPageChange ? (
                <nav
                    aria-label={t('admin-integrations.common.pagination')}
                    className="flex items-center justify-between text-sm"
                >
                    <span>
                        {t('admin-integrations.common.total', { count: pagination.total })}
                        {' · '}
                        {t('admin-integrations.common.pageOf', {
                            page: pagination.page,
                            totalPages: Math.max(pagination.totalPages, 1)
                        })}
                    </span>
                    <div className="flex gap-2">
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={pagination.page <= 1}
                            onClick={() => onPageChange(pagination.page - 1)}
                        >
                            {t('admin-integrations.common.previous')}
                        </Button>
                        <Button
                            variant="outline"
                            size="sm"
                            disabled={pagination.page >= pagination.totalPages}
                            onClick={() => onPageChange(pagination.page + 1)}
                        >
                            {t('admin-integrations.common.next')}
                        </Button>
                    </div>
                </nav>
            ) : null}
        </div>
    );
}
