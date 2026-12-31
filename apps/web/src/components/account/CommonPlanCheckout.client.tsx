import { useEffect, useId, useRef } from 'react';
import type { CommonPlanCheckout as Checkout } from '@/lib/billing/plan-change-offer';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { formatNoticeInstant } from '@/lib/listing/listing-notices';
import { PlanChangeCheckoutPending } from './PlanChangeCheckoutPending.client';
import styles from './PlanChangeOffer.module.css';

const ROOT = 'account.subscription.mine.planChange.fromCommonPlan';

/** Props of {@link CommonPlanCheckout}. */
export interface CommonPlanCheckoutProps {
    /** The checkout just created, with the days and the date the server charges by. */
    readonly checkout: Checkout;
    readonly locale: SupportedLocale;
}

/**
 * The step before leaving to Mercado Pago when a common plan changes to one for complexes or hotels
 * (HOS-55, AC-14.7): the days in the owner's favor and the first charge date. Only its button leaves
 * the page, and the change can still be cancelled. It takes focus when it opens, so a screen reader
 * says the title and the figures.
 */
export function CommonPlanCheckout({ checkout, locale }: CommonPlanCheckoutProps) {
    const { t, tPlural } = createTranslations(locale);
    const titleRef = useRef<HTMLHeadingElement>(null);
    const detailsId = useId();
    useEffect(() => titleRef.current?.focus(), []);
    const { creditDays, firstChargeAt, successorId, checkoutUrl } = checkout;
    const date = formatNoticeInstant({ iso: firstChargeAt, locale });
    return (
        <div
            className={styles.panel}
            data-testid="common-plan-checkout"
        >
            <PlanChangeCheckoutPending
                successorId={successorId}
                checkoutUrl={checkoutUrl}
                locale={locale}
                resumeLabel={t(`${ROOT}.goToCheckout`)}
            >
                <h4
                    ref={titleRef}
                    tabIndex={-1}
                    aria-describedby={detailsId}
                >
                    {t(`${ROOT}.checkoutTitle`)}
                </h4>
                <div
                    id={detailsId}
                    className={styles.panel}
                >
                    <p>
                        {creditDays > 0 &&
                            `${tPlural(`${ROOT}.creditDays`, creditDays, { count: creditDays })} `}
                        {date && t(`${ROOT}.firstCharge`, undefined, { date })}
                    </p>
                    <p>{t(`${ROOT}.untilAuthorized`)}</p>
                </div>
            </PlanChangeCheckoutPending>
        </div>
    );
}
