import {
    NewsletterScheduleFrequencyEnum as Frequency,
    NewsletterSoftCapPolicyEnum as Policy
} from '@repo/schemas';
import { useScheduleConfig } from '@/hooks/newsletter/use-newsletter-schedules';
import { useTranslations } from '@/hooks/use-translations';
import { scheduleKey } from './schedule-ui';

const intervalDays = { [Frequency.DAILY]: 1, [Frequency.WEEKLY]: 7, [Frequency.MONTHLY]: 28 };

/** Warn when the shortest recurrence interval is below the API's soft-cap window. */
export function SoftCapWarning({
    frequency,
    policy
}: Readonly<{ frequency: Frequency; policy: Policy }>) {
    const { t, tPlural } = useTranslations();
    const config = useScheduleConfig();
    if (policy !== Policy.RESPECT) return null;
    if (config.isError) return <p role="status">{t(`${scheduleKey}.configError`)}</p>;
    const days = config.data?.softCapDays;
    if (days === undefined || intervalDays[frequency] >= days) return null;
    return (
        <p
            role="status"
            className="rounded-md border bg-muted p-3 text-sm"
        >
            {tPlural(`${scheduleKey}.softCapWarning`, days)}
        </p>
    );
}
