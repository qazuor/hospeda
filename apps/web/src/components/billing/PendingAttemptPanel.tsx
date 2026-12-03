import {
    formatSignupWindowEnd,
    isDisplayableCheckoutUrl,
    resolveSignupPlanName,
    SIGNUP_CYCLE_LABEL_KEY,
    type SignupPendingAttempt
} from '@/lib/billing/signup-checkout';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { resolveSafeExternalUrl } from '@/lib/safe-external-url';
import styles from './SignupCheckout.module.css';
import { formatSignupAmount, SignupPromoLine } from './SignupPromoLine';

/** Present the pending attempt returned by signupNotice and its available actions. */
export function PendingAttemptPanel({
    attempt,
    locale,
    vertical = null,
    busy,
    onCancel
}: {
    readonly attempt: SignupPendingAttempt;
    /** Vertical of the plan, so the tourist plan reads as "Turista VIP" (HOS-2752). */
    readonly vertical?: string | null;
    readonly locale: SupportedLocale;
    readonly busy: boolean;
    readonly onCancel: () => void;
}) {
    const { t } = createTranslations(locale);
    const resumeHref = resolveSafeExternalUrl(
        attempt.checkoutUrl && isDisplayableCheckoutUrl({ checkoutUrl: attempt.checkoutUrl })
            ? attempt.checkoutUrl
            : undefined
    );
    const amount = formatSignupAmount({
        amount: attempt.plan.promo?.amount ?? attempt.plan.amount,
        currency: attempt.plan.currency,
        locale
    });
    const cycle = t(SIGNUP_CYCLE_LABEL_KEY[attempt.plan.cycle]);
    // The copy closes its sentence after `{{date}}`, and the es time format
    // already ends in "p. m." — drop that trailing period so the sentence does
    // not end in ".." (HOS-2388). Locales whose time ends otherwise are untouched.
    const date = formatSignupWindowEnd({
        iso: attempt.authorizationWindowEndsAt,
        locale
    }).replace(/\.$/, '');

    return (
        <div
            className={styles.pendingAttempt}
            data-testid="signup-checkout-pending-attempt"
            data-subscription-id={attempt.subscriptionId}
        >
            <h1>{t('billing.checkout.signup.pendingAttempt.title')}</h1>
            <p>
                {t('billing.checkout.signup.pendingAttempt.body', undefined, {
                    plan: resolveSignupPlanName({ plan: attempt.plan, vertical, t }),
                    amount,
                    cycle,
                    date
                })}
            </p>
            <SignupPromoLine
                plan={attempt.plan}
                locale={locale}
            />
            {attempt.takenBy === 'LIVE_PRINCIPAL' && (
                <p data-testid="signup-checkout-taken-by">
                    {t('account.subscription.signupTakenBy.livePrincipal')}
                </p>
            )}
            {resumeHref && (
                <a
                    data-testid="signup-checkout-pending-attempt-resume"
                    href={resumeHref}
                    rel="noopener noreferrer"
                >
                    {t('billing.checkout.signup.pendingAttempt.resume')}
                </a>
            )}
            <button
                type="button"
                data-testid="signup-checkout-pending-attempt-cancel"
                disabled={busy}
                onClick={onCancel}
            >
                {busy
                    ? t('billing.checkout.signup.pendingAttempt.cancelling')
                    : t('billing.checkout.signup.pendingAttempt.cancel')}
            </button>
        </div>
    );
}
