import { createTranslations, type SupportedLocale } from '@/lib/i18n';

/** Props of {@link PlanChangeBlockedNotice}. */
export interface PlanChangeBlockedNoticeProps {
    /** Status of the owner's subscription; `null` when they have none. */
    readonly status: string | null;
    /** `undefined` until their subscriptions are read. */
    readonly paymentMethod: 'CARD' | 'MANUAL' | undefined;
    /** Another plan change waits for its authorization in Mercado Pago. */
    readonly isCheckoutOpen: boolean;
    readonly locale: SupportedLocale;
}

/** Says on a plan card why the owner cannot change plans right now; nothing when they can. */
export function PlanChangeBlockedNotice({
    status,
    paymentMethod,
    isCheckoutOpen,
    locale
}: PlanChangeBlockedNoticeProps) {
    const { t } = createTranslations(locale);
    return (
        <>
            {status === 'PAUSED' && (
                <p data-testid="pricing-plan-change-paused">
                    {t('account.subscription.mine.planChange.reason.paused')}
                </p>
            )}
            {status === 'GRACE_PERIOD' && paymentMethod && (
                <p data-testid="pricing-plan-change-grace">
                    {t(`account.subscription.mine.graceChangePlan.${paymentMethod}`)}
                </p>
            )}
            {isCheckoutOpen && (
                <p data-testid="pricing-plan-change-checkout">
                    {t(
                        status === 'SUSPENDED'
                            ? 'account.subscription.mine.planChange.reason.successionCoverage'
                            : 'account.subscription.mine.planChange.reason.succession'
                    )}
                </p>
            )}
        </>
    );
}
