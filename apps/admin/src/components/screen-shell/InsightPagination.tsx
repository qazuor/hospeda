import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';

/** Shares server-side paging controls and the result count across paginated screens. */
export function InsightPagination({
    page,
    pagination,
    stale,
    onPage
}: {
    readonly page: number;
    readonly pagination: { readonly total: number; readonly hasNextPage: boolean };
    readonly stale: boolean;
    readonly onPage: (page: number) => void;
}) {
    const { t, tPlural } = useTranslations();
    return (
        <div className="flex flex-wrap items-center gap-2">
            <span aria-live="polite">
                {tPlural('admin-billing.insights.results', pagination.total)}
            </span>
            <Button
                type="button"
                variant="outline"
                disabled={page <= 1 || stale}
                onClick={() => onPage(page - 1)}
            >
                {t('admin-billing.insights.previous')}
            </Button>
            <Button
                type="button"
                variant="outline"
                disabled={!pagination.hasNextPage || stale}
                onClick={() => onPage(page + 1)}
            >
                {t('admin-billing.insights.next')}
            </Button>
        </div>
    );
}
