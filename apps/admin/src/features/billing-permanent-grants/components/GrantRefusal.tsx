import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { GRANT_REFUSAL_KEYS, readGrantRefusal } from '../grant-refusals';

/**
 * Says why an act or a read of permanent grants failed.
 *
 * @param props.error - What the request rejected with.
 * @param props.onRetry - Asks again. Offered only for a failure without a business reason: asking
 * again does not change a refusal.
 */
export function GrantRefusal({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
    const { t } = useTranslations();
    const reason = readGrantRefusal(error);
    const message = (
        <p
            role="alert"
            data-testid="permanent-grant-refusal"
        >
            {reason && GRANT_REFUSAL_KEYS[reason]
                ? t(GRANT_REFUSAL_KEYS[reason])
                : reason
                  ? t('admin-billing.permanentGrants.unknownRefusal', { reason })
                  : t('admin-billing.permanentGrants.loadError')}
        </p>
    );
    if (reason || !onRetry) return message;
    return (
        <div className="flex flex-wrap items-center gap-2">
            {message}
            <Button
                type="button"
                variant="outline"
                onClick={onRetry}
                data-testid="permanent-grant-retry"
            >
                {t('admin-common.listStates.retry')}
            </Button>
        </div>
    );
}
