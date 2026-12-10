import {
    NewsletterScheduleFrequencyEnum as Frequency,
    NewsletterSoftCapPolicyEnum as Policy
} from '@repo/schemas';
import { useScheduleConfig } from '@/hooks/newsletter/use-newsletter-schedules';
import { useTranslations } from '@/hooks/use-translations';
import { scheduleKey } from './schedule-ui';

const intervalDays = { [Frequency.DAILY]: 1, [Frequency.WEEKLY]: 7, [Frequency.MONTHLY]: 28 };

/** Warn when the cadence alone can exceed the rolling cap. */
export function SoftCapWarning({
    frequency,
    policy
}: Readonly<{ frequency: Frequency; policy: Policy }>) {
    const { t, tPlural } = useTranslations();
    const config = useScheduleConfig();
    if (policy !== Policy.RESPECT) return null;
    const cap = config.data?.weeklyCap;
    if (config.isError || (config.data && cap === undefined)) {
        return <p role="status">{t(`${scheduleKey}.configError`)}</p>;
    }
    if (cap === undefined || intervalDays[frequency] * cap >= 7) return null;
    return (
        <p
            role="status"
            className="rounded-md border bg-muted p-3 text-sm"
        >
            {tPlural(`${scheduleKey}.softCapWarning`, cap)}
        </p>
    );
}
