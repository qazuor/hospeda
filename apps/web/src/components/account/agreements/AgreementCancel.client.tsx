import type { AgreedPlanEntry } from '@/lib/billing/agreed-plan-view';
import { formatSelfCancelDate } from '@/lib/billing/self-cancel';
import { createT, type SupportedLocale } from '@/lib/i18n';
import { SubscriptionCancel } from '../SubscriptionCancel.client';
import styles from './AgreedPlanCard.module.css';

/** Cancel the agreement's payer only; children never become independent actions. */
export function AgreementCancel({
    entry,
    locale,
    readOnly = false
}: {
    readonly entry: AgreedPlanEntry;
    readonly locale: SupportedLocale;
    readonly readOnly?: boolean;
}) {
    const t = createT(locale);
    const payer = entry.payer;
    if (!payer) return null;
    if (payer.status === 'CANCEL_SCHEDULED')
        return payer.serviceEndsAt ? (
            <p>
                {t('account.subscription.mine.scheduledUntil', undefined, {
                    date: formatSelfCancelDate({ iso: payer.serviceEndsAt, locale }) ?? ''
                })}
            </p>
        ) : null;
    if (readOnly || !['ACTIVE', 'GRACE_PERIOD', 'SUSPENDED'].includes(payer.status)) return null;
    return (
        <div className={styles.cancel}>
            <SubscriptionCancel
                subscriptionId={payer.subscriptionId}
                locale={locale}
                planName={entry.tradeName}
                verticalLabel={t('billing.agreements.summary.title')}
                agreement
            />
        </div>
    );
}
