import type { AgreedPlanEntry } from '@/lib/billing/agreed-plan-view';
import { formatPrice } from '@/lib/format-utils';
import { createT, type SupportedLocale } from '@/lib/i18n';
import { PlanSummaryFact } from '../ui';
import styles from './AgreedPlanCard.module.css';

/** Plain-text payment instructions shared by the private card and signed-link page. */
export function AgreementManualPayment({
    installment,
    howToPay,
    locale,
    suspended = false
}: {
    readonly installment: Pick<
        NonNullable<AgreedPlanEntry['openInstallment']>,
        'amountMinor' | 'lastPayableDay' | 'first'
    > | null;
    readonly howToPay: string | null;
    readonly locale: SupportedLocale;
    readonly suspended?: boolean;
}) {
    const t = createT(locale);
    if (!installment) return null;
    // A civil day is not an instant. Construct its components, then format in that same zone.
    const [year, month, day] = installment.lastPayableDay.split('-').map(Number);
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
        new Date(Date.UTC(year, month - 1, day))
    );
    return (
        <div className={styles.payment}>
            <div className={styles.details}>
                <PlanSummaryFact
                    label={t(
                        installment.first
                            ? 'billing.agreements.manual.firstPayment'
                            : 'billing.agreements.manual.nextPayment'
                    )}
                >
                    {formatPrice({
                        amount: installment.amountMinor / 100,
                        currency: 'ARS',
                        locale,
                        showDecimals: true
                    })}
                </PlanSummaryFact>
                <p>{t('billing.agreements.manual.lastDay', undefined, { date })}</p>
                {installment.first && <p>{t('billing.agreements.manual.startsOnPayment')}</p>}
                {suspended && <p>{t('billing.agreements.manual.resumesOnPayment')}</p>}
            </div>
            <div className={styles.details}>
                <h4>{t('billing.agreements.manual.howToPayTitle')}</h4>
                <p className={styles.instructions}>
                    {howToPay?.trim() ? howToPay : t('billing.agreements.manual.howToPayDefault')}
                </p>
            </div>
        </div>
    );
}
