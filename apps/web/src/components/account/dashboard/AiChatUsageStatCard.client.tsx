/**
 * The owner dashboards' «AI chat usage» card (HOS-2674 US-7): how much of the
 * monthly AI chat quota of ONE vertical the owner has used, and when it renews.
 *
 * It settles on its own and never hurts the dashboard around it: a failed read,
 * or a vertical the owner is not entitled to (absent from the response), renders
 * NOTHING, not an error (AC-7.5, AC-7.6). While loading it shows the kit's
 * skeleton.
 *
 * States: normal, near the limit (80%, the same `resolveAiQuotaThreshold` that
 * triggers the email), at the limit (tourists are sent to Consultar) and
 * unlimited (no fraction).
 *
 * @module components/account/dashboard/AiChatUsageStatCard
 */

import { ChatIcon } from '@repo/icons';
import type { AiOwnerChatUsage } from '@repo/schemas';
import { resolveAiQuotaThreshold } from '@repo/utils';
import { Skeleton, TextLink } from '@/components/account/ui';
import { useAiUsage } from '@/hooks/use-ai-usage';
import { formatAiQuotaResetDate } from '@/lib/ai-quota-reset-date';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './AiChatUsageStatCard.module.css';

/** Props of {@link AiChatUsageStatCard}. */
export interface AiChatUsageStatCardProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** Which vertical's balance this card shows. */
    readonly vertical: AiOwnerChatUsage['vertical'];
    /** Where «Ver planes» goes: the owner plans page of this vertical. */
    readonly plansHref: string;
}

/**
 * «AI chat usage» card of an owner dashboard.
 *
 * @param props - See {@link AiChatUsageStatCardProps}.
 * @returns The card, a skeleton while loading, or `null`.
 */
export function AiChatUsageStatCard({ locale, vertical, plansHref }: AiChatUsageStatCardProps) {
    const { t, tPlural } = createTranslations(locale);
    const { status, data } = useAiUsage({ scope: 'owner', enabled: true });
    const title = t('account.ownerDashboard.aiChatUsage.title');
    const icon = (
        <span
            className={styles.icon}
            aria-hidden="true"
        >
            <ChatIcon size={20} />
        </span>
    );

    if (!data) {
        // Failed first read: no card (AC-7.6). Anything else is still loading.
        if (status === 'error') return null;
        return (
            <div
                className={styles.card}
                data-widget={`aiChatUsage-${vertical}`}
                data-state="loading"
            >
                <div className={styles.head}>
                    {icon}
                    <p className={styles.title}>{title}</p>
                </div>
                <Skeleton.Stat locale={locale} />
            </div>
        );
    }

    const entry = data.owner?.find((candidate) => candidate.vertical === vertical);
    if (!entry) return null;

    const { balance } = entry;
    const date = formatAiQuotaResetDate({ resetsAt: data.period.resetsAt, locale });

    if (balance.kind === 'unlimited') {
        return (
            <div
                className={styles.card}
                data-widget={`aiChatUsage-${vertical}`}
                data-state="unlimited"
            >
                <div className={styles.head}>
                    {icon}
                    <p className={styles.title}>{title}</p>
                </div>
                <p className={styles.line}>{t('account.ownerDashboard.aiChatUsage.unlimited')}</p>
            </div>
        );
    }

    const { used, limit } = balance;
    const exhausted = used >= limit;
    const { threshold } = resolveAiQuotaThreshold({ used, limit });
    const state = exhausted ? 'at-limit' : threshold === 80 ? 'near-limit' : 'normal';

    return (
        <div
            className={styles.card}
            data-widget={`aiChatUsage-${vertical}`}
            data-state={state}
        >
            <div className={styles.head}>
                {icon}
                <p className={styles.title}>{title}</p>
            </div>
            <p className={styles.line}>
                {tPlural('account.ownerDashboard.aiChatUsage.used', limit, { used, limit })}
            </p>
            <p className={styles.resets}>
                {t('account.ownerDashboard.aiChatUsage.resets', undefined, { date })}
            </p>
            {exhausted ? (
                <p className={styles.notice}>
                    {t('account.ownerDashboard.aiChatUsage.atLimit', undefined, { date })}
                </p>
            ) : state === 'near-limit' ? (
                <p className={styles.notice}>{t('account.ownerDashboard.aiChatUsage.nearLimit')}</p>
            ) : null}
            {state === 'normal' ? null : (
                <TextLink
                    href={plansHref}
                    className={styles.link}
                >
                    {t('account.ownerDashboard.aiChatUsage.cta')}
                </TextLink>
            )}
        </div>
    );
}
