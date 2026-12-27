import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors';
import { QueryErrorState } from './QueryErrorState';

/** Props for {@link DetailErrorState}. */
export interface DetailErrorStateProps {
    /** The error of the query that loads the record. */
    readonly error: unknown;
    /** Runs the query again. */
    readonly onRetry: () => void;
}

/**
 * {@link QueryErrorState} for the record a detail page is about. A 404 says the
 * record was not found and offers no retry: asking again gives the same answer.
 */
export function DetailErrorState({ error, onRetry }: DetailErrorStateProps) {
    const { t } = useTranslations();
    const isNotFound = isApiError(error) && error.status === 404;

    return (
        <QueryErrorState
            error={error}
            title={t(
                isNotFound
                    ? 'admin-common.detailStates.notFound'
                    : 'admin-common.detailStates.loadErrorTitle'
            )}
            onRetry={isNotFound ? undefined : onRetry}
        />
    );
}
