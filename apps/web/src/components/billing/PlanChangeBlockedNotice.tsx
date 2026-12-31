import { courtesyPlanChangeText } from '@/lib/billing/courtesy-plan-change';
import type { PlanChangeOwnerNotice } from '@/lib/billing/plan-change-owner-notice';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';

/** Props of {@link PlanChangeBlockedNotice}. */
export interface PlanChangeBlockedNoticeProps {
    /** Status of the owner's subscription; `null` when they have none. */
    readonly status: string | null;
    /** `undefined` until their subscriptions are read; `null` when they could not be. */
    readonly ownerNotice: PlanChangeOwnerNotice | null | undefined;
    /** Another plan change waits for its authorization in Mercado Pago. */
    readonly isCheckoutOpen: boolean;
    readonly locale: SupportedLocale;
}

/** Says on a plan card why the owner cannot change plans right now; nothing when they can. */
export function PlanChangeBlockedNotice({
    status,
    ownerNotice,
    isCheckoutOpen,
    locale
}: PlanChangeBlockedNoticeProps) {
    const { t } = createTranslations(locale);
    const pause = ownerNotice?.pause;
    return (
        <>
            {/* The cause of the pause decides the way out, so it waits for that read. */}
            {status === 'PAUSED' && ownerNotice !== undefined && (
                <p data-testid="pricing-plan-change-paused">
                    {pause?.reason === 'COURTESY'
                        ? courtesyPlanChangeText({
                              expectedEndAt: pause.expectedEndAt,
                              locale,
                              t
                          })
                        : t('account.subscription.mine.planChange.reason.paused')}
                </p>
            )}
            {status === 'GRACE_PERIOD' && ownerNotice && (
                <p data-testid="pricing-plan-change-grace">
                    {t(`account.subscription.mine.graceChangePlan.${ownerNotice.paymentMethod}`)}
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
