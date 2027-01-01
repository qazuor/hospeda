import type { ReactNode } from 'react';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors';

interface QueryStateProps {
    readonly query: {
        readonly data: unknown;
        readonly isPending: boolean;
        readonly error: unknown;
        readonly refetch: () => unknown;
    };
    readonly isEmpty: boolean;
    readonly emptyTitle: string;
    readonly filteredEmptyTitle?: string;
    readonly emptyAction?: ReactNode;
    readonly hasActiveFilters?: boolean;
    readonly onClearFilters?: () => void;
    readonly notFoundTitle?: string;
    readonly children: ReactNode;
}

/** Separates first-load failure from background failure and keeps stale content available. */
export function QueryState({
    query,
    isEmpty,
    emptyTitle,
    filteredEmptyTitle,
    emptyAction,
    hasActiveFilters,
    onClearFilters,
    notFoundTitle,
    children
}: QueryStateProps) {
    const { t } = useTranslations();
    const retry = () => {
        void query.refetch();
    };
    if (query.isPending) return <p role="status">{t('admin-common.listStates.loading')}</p>;
    if (query.error && query.data === undefined) {
        if (notFoundTitle && isApiError(query.error) && query.error.status === 404) {
            return <p role="status">{notFoundTitle}</p>;
        }
        return (
            <QueryErrorState
                error={query.error}
                onRetry={retry}
                title={t('admin-common.listStates.loadDataError')}
            />
        );
    }
    return (
        <>
            {query.error && (
                <p
                    role="status"
                    className="flex items-center gap-2 text-muted-foreground text-sm"
                >
                    {t('admin-common.listStates.staleDataError')}
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={retry}
                    >
                        {t('admin-common.listStates.retry')}
                    </Button>
                </p>
            )}
            {isEmpty ? (
                <div className="space-y-3 rounded-lg border border-dashed p-8 text-center">
                    <p>
                        {hasActiveFilters
                            ? (filteredEmptyTitle ?? t('admin-common.listStates.noFilterResults'))
                            : emptyTitle}
                    </p>
                    {hasActiveFilters && onClearFilters && (
                        <Button
                            type="button"
                            variant="outline"
                            onClick={onClearFilters}
                        >
                            {t('admin-common.listStates.clearFilters')}
                        </Button>
                    )}
                    {emptyAction}
                </div>
            ) : (
                children
            )}
        </>
    );
}
