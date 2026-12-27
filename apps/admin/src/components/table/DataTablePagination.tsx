import { useTranslations } from '@/hooks/use-translations';

/** Sizes offered when the screen does not declare its own. */
const DEFAULT_PAGE_SIZE_OPTIONS: readonly number[] = [10, 20, 30, 50];

/** Props for {@link DataTablePagination}. */
export interface DataTablePaginationProps {
    readonly page: number;
    readonly pageSize: number;
    readonly pageCount: number;
    readonly onPageChange: (page: number) => void;
    readonly onPageSizeChange: (pageSize: number) => void;
    /** Sizes the list accepts; defaults to `[10, 20, 30, 50]`. */
    readonly pageSizeOptions?: readonly number[];
}

/** Footer of the `DataTable`: current page, rows per page, previous and next. */
export function DataTablePagination({
    page,
    pageSize,
    pageCount,
    onPageChange,
    onPageSizeChange,
    pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS
}: DataTablePaginationProps) {
    const { t } = useTranslations();

    // If the current size is not among the offered ones, add it: the selector
    // would otherwise show a size the list is not using.
    const options =
        pageSizeOptions.includes(pageSize) || pageSizeOptions.length === 0
            ? pageSizeOptions
            : [...pageSizeOptions, pageSize].sort((a, b) => a - b);

    return (
        <div className="flex items-center justify-between">
            <div className="text-muted-foreground text-sm">
                {t('ui.table.pageInfo', { page, pageCount })}
            </div>
            <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 text-sm">
                    <span>{t('ui.table.rows')}:</span>
                    <select
                        className="rounded border px-2 py-1"
                        value={pageSize}
                        onChange={(e) => onPageSizeChange(Number(e.target.value))}
                        aria-label={t('ui.accessibility.rowsPerPage')}
                    >
                        {options.map((n) => (
                            <option
                                key={n}
                                value={n}
                            >
                                {n}
                            </option>
                        ))}
                    </select>
                </label>
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        className="rounded border px-2 py-1 disabled:opacity-50"
                        onClick={() => onPageChange(Math.max(1, page - 1))}
                        disabled={page <= 1}
                    >
                        {t('ui.table.prev')}
                    </button>
                    <button
                        type="button"
                        className="rounded border px-2 py-1 disabled:opacity-50"
                        onClick={() => onPageChange(Math.min(pageCount, page + 1))}
                        disabled={page >= pageCount}
                    >
                        {t('ui.table.next')}
                    </button>
                </div>
            </div>
        </div>
    );
}
