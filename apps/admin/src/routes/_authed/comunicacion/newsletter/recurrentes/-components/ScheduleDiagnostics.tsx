import { NewsletterScheduleLocaleSchema, type NewsletterScheduleRun } from '@repo/schemas';
import { Badge } from '@/components/ui/badge';
import { useTranslations } from '@/hooks/use-translations';
import { scheduleKey } from './schedule-ui';

/** Translate a run status with a badge shared by history and run detail. */
export function RunStatus({ status }: Readonly<{ status: NewsletterScheduleRun['status'] }>) {
    const { t } = useTranslations();
    return (
        <Badge
            variant={
                status === 'failed' ? 'destructive' : status === 'sent' ? 'default' : 'secondary'
            }
            data-testid="schedule-run-status"
            data-status={status}
        >
            {t(`${scheduleKey}.runStatus.${status}`)}
        </Badge>
    );
}

/** Render known server warnings without exposing untranslated diagnostics. */
export function ScheduleWarnings({ warnings }: Readonly<{ warnings: readonly string[] }>) {
    const { t } = useTranslations();
    if (!warnings.length) return null;
    return (
        <ul className="list-disc space-y-1 pl-5 text-sm">
            {[...new Set(warnings)].map((warning) => {
                const [code, language] = warning.split(':');
                const locale = NewsletterScheduleLocaleSchema.safeParse(language);
                const locales = locale.success ? t(`${scheduleKey}.locale.${locale.data}`) : '—';
                switch (code) {
                    case 'locale_without_body':
                    case 'no_eligible_subscribers':
                    case 'sent_items_mismatch':
                        return (
                            <li key={warning}>
                                {t(`${scheduleKey}.warning.${code}`, { locales })}
                            </li>
                        );
                    default:
                        return <li key={warning}>{t(`${scheduleKey}.warning.other`)}</li>;
                }
            })}
        </ul>
    );
}

/** Display a known skip or failure reason, with a fallback for future codes. */
export function RunReason({ reason }: Readonly<{ reason: string }>) {
    const { t } = useTranslations();
    switch (reason) {
        case 'below_min':
        case 'no_audience':
        case 'outside_catch_up':
        case 'stale_claim':
        case 'skip_next_run':
        case 'skip_until':
        case 'paused':
            return <>{t(`${scheduleKey}.reason.${reason}`)}</>;
        default:
            return <>{t(`${scheduleKey}.reason.other`)}</>;
    }
}
