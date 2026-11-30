/**
 * @file PendingAuthorizationActions.client.tsx
 * @description The way out of a subscription stuck in `PENDING_AUTHORIZATION` (HOS-2714):
 * finish the payment in Mercado Pago with the link already stored for THIS attempt, or
 * cancel the attempt after a confirmation. When the attempt is over, it says so and offers
 * to start again. It never creates a subscription: resuming is a plain link to the stored
 * attempt, cancelling is the existing S40 route.
 */
import { useState } from 'react';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { scheduleSubscriptionRefresh } from '@/lib/billing/refresh-subscription-card';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './PlanChangeOffer.module.css';
import { Alert, Button, ConfirmDialog, LinkButton } from './ui';

/** Props of {@link PendingAuthorizationActions}. */
export interface PendingAuthorizationActionsProps {
    /** The pending subscription S40 abandons when the person cancels. */
    readonly subscriptionId: string;
    /** `resumable`: finish the payment; `expired`: the window closed; `noLink`: no usable link. */
    readonly view: 'resumable' | 'expired' | 'noLink';
    /** Safe external link of the stored attempt; present only for `resumable`. */
    readonly resumeHref: string | null;
    /** Localized instant the window closes, shown only while the attempt is alive. */
    readonly deadline: string | null;
    /** Localized plan name, for the confirmation and the expiry notice. */
    readonly planName: string;
    /** Locale-prefixed plans page of the vertical, where starting again begins. */
    readonly startAgainHref: string;
    readonly locale: SupportedLocale;
}

/**
 * Actions of a card waiting for the payer to authorize the payment.
 *
 * @param props - See {@link PendingAuthorizationActionsProps}.
 * @returns The resume link, the cancel button with its confirmation, or the expiry notice.
 */
export function PendingAuthorizationActions({
    subscriptionId,
    view,
    resumeHref,
    deadline,
    planName,
    startAgainHref,
    locale
}: PendingAuthorizationActionsProps) {
    const { t } = createTranslations(locale);
    const [confirming, setConfirming] = useState(false);
    const [done, setDone] = useState(false);

    /** Abandons the attempt. A refusal rejects so the dialog stays open with its own error. */
    async function cancelAttempt() {
        const result = await billingSubscriptionApi.cancelPendingAttempt({ subscriptionId });
        if (!result.ok) throw new Error('pending-attempt-cancellation-refused');
        setConfirming(false);
        setDone(true);
        scheduleSubscriptionRefresh({});
    }

    if (done)
        return (
            <p
                className={styles.root}
                aria-live="polite"
                data-testid="my-subscription-pending-cancelled"
            >
                {t('account.subscription.mine.pendingAuthorization.cancelled')}
            </p>
        );

    return (
        <section
            className={styles.root}
            data-testid="my-subscription-pending-authorization"
            data-view={view}
        >
            {view === 'expired' && (
                <Alert
                    tone="warning"
                    locale={locale}
                    title={t('account.subscription.mine.pendingAuthorization.expired.title')}
                    action={
                        <LinkButton
                            href={startAgainHref}
                            data-testid="my-subscription-pending-start-again"
                        >
                            {t('account.subscription.mine.pendingAuthorization.expired.cta')}
                        </LinkButton>
                    }
                >
                    {t('account.subscription.mine.pendingAuthorization.expired.body', undefined, {
                        plan: planName
                    })}
                </Alert>
            )}
            {view === 'noLink' && (
                <p data-testid="my-subscription-pending-no-link">
                    {t('account.subscription.mine.pendingAuthorization.noLink')}
                </p>
            )}
            {view === 'resumable' && deadline && (
                <p data-testid="my-subscription-pending-deadline">
                    {t('account.subscription.mine.pendingAuthorization.deadline', undefined, {
                        date: deadline
                    })}
                </p>
            )}
            <div className={styles.actions}>
                {view === 'resumable' && resumeHref && (
                    <LinkButton
                        size="md"
                        href={resumeHref}
                        data-testid="my-subscription-pending-resume"
                    >
                        {t('account.subscription.mine.pendingAuthorization.resume')}
                    </LinkButton>
                )}
                <Button
                    variant="secondary"
                    size="md"
                    data-testid="my-subscription-pending-cancel"
                    onClick={() => setConfirming(true)}
                >
                    {t('account.subscription.mine.pendingAuthorization.cancel')}
                </Button>
            </div>
            {view === 'resumable' && (
                <p data-testid="my-subscription-pending-stuck-hint">
                    {t('account.subscription.mine.pendingAuthorization.stuckHint')}
                </p>
            )}
            <ConfirmDialog
                open={confirming}
                locale={locale}
                title={t('account.subscription.mine.pendingAuthorization.confirm.title')}
                description={t(
                    'account.subscription.mine.pendingAuthorization.confirm.body',
                    undefined,
                    {
                        plan: planName
                    }
                )}
                confirmLabel={t('account.subscription.mine.pendingAuthorization.confirm.action')}
                cancelLabel={t('account.subscription.mine.pendingAuthorization.confirm.keep')}
                onConfirm={cancelAttempt}
                onCancel={() => setConfirming(false)}
            />
        </section>
    );
}
