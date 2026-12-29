import type { TranslationKey } from '@repo/i18n';
import { NotificationIcon } from '@repo/icons';
import { Link } from '@tanstack/react-router';
import { useTranslations } from '@/hooks/use-translations';
import { usePendingWork } from '../hooks/usePendingWork';

/** Links to the inbox and observes the same pending work snapshot. */
export function PendingWorkBell() {
    const { t } = useTranslations();
    const { data, isError } = usePendingWork();
    const incomplete = Boolean(data?.unreadableCount);
    const label = isError
        ? t('admin-pages.pendingWork.bellUnavailable' as TranslationKey)
        : data
          ? t(
                (incomplete
                    ? 'admin-pages.pendingWork.bellIncomplete'
                    : 'admin-pages.pendingWork.bellTotal') as TranslationKey,
                { count: data.knownTotal }
            )
          : t('admin-pages.pendingWork.title');

    return (
        <Link
            to="/pendientes"
            aria-label={label}
            title={label}
            data-tour="notifications"
            className="relative inline-flex h-9 min-w-9 items-center justify-center rounded-md px-1 hover:bg-white/60 hover:text-primary"
        >
            <NotificationIcon
                className="icon-river-header h-5 w-5"
                aria-hidden="true"
            />
            {isError || (data && (data.knownTotal > 0 || incomplete)) ? (
                <span
                    aria-hidden="true"
                    className="rounded-full bg-primary px-1 text-primary-foreground text-xs"
                >
                    {isError ? '!' : `${data?.knownTotal}${incomplete ? '+' : ''}`}
                </span>
            ) : null}
        </Link>
    );
}
