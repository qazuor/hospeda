import { AlertCircleIcon } from '@repo/icons';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import { getFriendlyErrorInfo } from '@/lib/errors';

/** Props for {@link QueryErrorState}. */
export interface QueryErrorStateProps {
    /** The error of the query. */
    readonly error: unknown;
    /** Runs the query again. Without it, there is no retry button. */
    readonly onRetry?: () => void;
    /** What could not be loaded. Falls back to the title of the error itself. */
    readonly title?: string;
}

/**
 * Tells that a query failed, why, and offers to run it again. For any surface
 * that loads data: tables, tabs, cards.
 */
export function QueryErrorState({ error, onRetry, title }: QueryErrorStateProps) {
    const { t } = useTranslations();
    const info = getFriendlyErrorInfo(error);

    return (
        <div
            role="alert"
            className="flex flex-col items-center justify-center rounded-lg border border-destructive/50 bg-destructive/10 p-8 text-center"
        >
            <AlertCircleIcon
                className="mb-3 h-8 w-8 text-destructive"
                aria-hidden="true"
            />
            <p className="font-heading text-base text-foreground">{title ?? info.title}</p>
            <p className="mt-1 text-muted-foreground text-sm">{info.description}</p>
            {onRetry && (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-4"
                    onClick={onRetry}
                >
                    {t('admin-common.listStates.retry')}
                </Button>
            )}
        </div>
    );
}
