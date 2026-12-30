/**
 * @file PendingAuthorizationActions.client.tsx
 * @description The way out of a subscription stuck in `PENDING_AUTHORIZATION` (HOS-2714):
 * finish the payment in Mercado Pago with the link already stored for THIS attempt, or
 * cancel the attempt after a confirmation. When the attempt is over, it says so and offers
 * to start again. It never creates a subscription: resuming goes to the stored attempt after
 * asking whether Mercado Pago still accepts it (HOS-4525), cancelling is the existing S40 route.
 */
import { useState } from 'react';
import { useResumeCheckout } from '@/hooks/use-resume-checkout';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import type { PendingAuthorizationRejection } from '@/lib/billing/pending-authorization';
import { scheduleSubscriptionRefresh } from '@/lib/billing/refresh-subscription-card';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './PlanChangeOffer.module.css';
import { RefusedCreationRetry } from './RefusedCreationRetry.client';
import { Alert, Button, ConfirmDialog, LinkButton } from './ui';

/** Props of {@link PendingAuthorizationActions}. */
export interface PendingAuthorizationActionsProps {
    /** The pending subscription S40 abandons when the person cancels. */
    readonly subscriptionId: string;
    /** The server's state of the attempt: `resumable` is its `open`. */
    readonly view: 'resumable' | 'expired' | 'preparing' | 'unavailable';
    /** The server says S40 accepts the cancellation; the button never shows otherwise. */
    readonly cancellable: boolean;
    /** Safe external link of the stored attempt; present only for `resumable`. */
    readonly resumeHref: string | null;
    /** Localized instant the window closes (date, time and market zone), only while alive. */
    readonly deadline: string | null;
    /** Localized plan name, for the confirmation and the expiry notice. */
    readonly planName: string;
    /** Locale-prefixed plans page of the vertical, where starting again begins. */
    readonly startAgainHref: string;
    /** WhatsApp link of the brand line, or null when it is not dialable. */
    readonly whatsappHref: string | null;
    /**
     * Why the provider refused the attempt's creation (HOS-2728), only on `unavailable`: the card
     * then offers the fix in place, and keeps the support line as extra help.
     */
    readonly rejection?: PendingAuthorizationRejection | null;
    readonly locale: SupportedLocale;
}

/** The API's 409 reasons S40 answers; anything else keeps the dialog's generic error. */
const REFUSED_REASONS: readonly string[] = ['COMMITMENT_TAKEN', 'PREVIOUS_ATTEMPT_IN_PROGRESS'];

/**
 * Actions of a card waiting for the payer to authorize the payment.
 *
 * Every button is gated on what the server resolved: the link only when the attempt is `open`,
 * cancelling only when it is `cancellable`. Where neither is possible the card says why and
 * points to the support line, never to an action the server would refuse.
 *
 * @param props - See {@link PendingAuthorizationActionsProps}.
 * @returns The resume link, the cancel button with its confirmation, or the matching notice.
 */
export function PendingAuthorizationActions({
    subscriptionId,
    view,
    cancellable,
    resumeHref,
    deadline,
    planName,
    startAgainHref,
    whatsappHref,
    rejection = null,
    locale
}: PendingAuthorizationActionsProps) {
    const { t } = createTranslations(locale);
    const [confirming, setConfirming] = useState(false);
    const [done, setDone] = useState(false);
    const [processing, setProcessing] = useState(false);
    const checkout = useResumeCheckout({ subscriptionId });

    /**
     * Abandons the attempt. A 409 means the provider already moved (a payment is being
     * processed) or the attempt is still being prepared: it closes the dialog and says so.
     * Any other refusal rejects so the dialog stays open with its own error.
     */
    async function cancelAttempt() {
        const result = await billingSubscriptionApi.cancelPendingAttempt({ subscriptionId });
        if (!result.ok) {
            if (
                result.error.status === 409 &&
                REFUSED_REASONS.includes(result.error.reason ?? '')
            ) {
                setConfirming(false);
                setProcessing(true);
                return;
            }
            throw new Error('pending-attempt-cancellation-refused');
        }
        setConfirming(false);
        setDone(true);
        if (view !== 'expired') scheduleSubscriptionRefresh({});
    }

    const reload = (
        <Button
            variant="secondary"
            size="md"
            data-testid="my-subscription-pending-reload"
            onClick={() => window.location.reload()}
        >
            {t('account.subscription.mine.pendingAuthorization.reload')}
        </Button>
    );
    const support = whatsappHref ? (
        <LinkButton
            href={whatsappHref}
            external
            locale={locale}
            variant="secondary"
            size="md"
            data-testid="my-subscription-pending-support"
        >
            {t('account.subscription.mine.pendingAuthorization.support')}
        </LinkButton>
    ) : null;

    if (done)
        return (
            <div
                className={styles.root}
                aria-live="polite"
                data-testid="my-subscription-pending-cancelled"
            >
                <p>{t('account.subscription.mine.pendingAuthorization.cancelled')}</p>
                {view === 'expired' && (
                    <LinkButton
                        href={startAgainHref}
                        data-testid="my-subscription-pending-start-again"
                    >
                        {t('account.subscription.mine.pendingAuthorization.expired.cta')}
                    </LinkButton>
                )}
            </div>
        );

    if (checkout.state === 'closed' || checkout.state === 'changed')
        return (
            <p
                className={styles.root}
                role="status"
                data-testid={`my-subscription-pending-${checkout.state}`}
            >
                {t(
                    checkout.state === 'closed'
                        ? 'account.subscription.mine.pendingAuthorization.closed'
                        : 'account.subscription.mine.pendingAuthorization.changed'
                )}
            </p>
        );

    if (processing || checkout.state === 'processing')
        return (
            <div
                className={styles.root}
                role="status"
                data-testid="my-subscription-pending-processing"
            >
                <p>{t('account.subscription.mine.pendingAuthorization.processing')}</p>
                {reload}
            </div>
        );

    return (
        <section
            className={styles.root}
            data-testid="my-subscription-pending-authorization"
            data-view={view}
            data-cancellable={cancellable}
        >
            {view === 'expired' && (
                <Alert
                    tone="warning"
                    locale={locale}
                    title={t('account.subscription.mine.pendingAuthorization.expired.title')}
                >
                    {t(
                        cancellable
                            ? 'account.subscription.mine.pendingAuthorization.expired.bodyCancellable'
                            : 'account.subscription.mine.pendingAuthorization.expired.bodySupport',
                        undefined,
                        { plan: planName }
                    )}
                </Alert>
            )}
            {view === 'preparing' && (
                <p data-testid="my-subscription-pending-preparing">
                    {t('account.subscription.mine.pendingAuthorization.preparing')}
                </p>
            )}
            {view === 'unavailable' && rejection && (
                <RefusedCreationRetry
                    rejection={rejection}
                    cancellable={cancellable}
                    locale={locale}
                />
            )}
            {view === 'unavailable' && !rejection && (
                <p data-testid="my-subscription-pending-unavailable">
                    {t(
                        cancellable
                            ? 'account.subscription.mine.pendingAuthorization.unavailableCancellable'
                            : 'account.subscription.mine.pendingAuthorization.unavailableSupport'
                    )}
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
                        aria-busy={checkout.state === 'checking'}
                        onClick={(event) => void checkout.resume(event)}
                    >
                        {t(
                            checkout.state === 'checking'
                                ? 'account.subscription.mine.pendingAuthorization.checking'
                                : 'account.subscription.mine.pendingAuthorization.resume'
                        )}
                    </LinkButton>
                )}
                {view === 'preparing' && reload}
                {cancellable && (
                    <Button
                        variant="secondary"
                        size="md"
                        data-testid="my-subscription-pending-cancel"
                        disabled={checkout.state === 'checking'}
                        onClick={() => setConfirming(true)}
                    >
                        {t('account.subscription.mine.pendingAuthorization.cancel')}
                    </Button>
                )}
                {(!cancellable || (view === 'unavailable' && rejection)) &&
                    view !== 'preparing' &&
                    support}
            </div>
            {view === 'resumable' && cancellable && (
                <p data-testid="my-subscription-pending-stuck-hint">
                    {t('account.subscription.mine.pendingAuthorization.stuckHint')}
                </p>
            )}
            {cancellable && (
                <ConfirmDialog
                    open={confirming}
                    locale={locale}
                    title={t('account.subscription.mine.pendingAuthorization.confirm.title')}
                    description={t(
                        'account.subscription.mine.pendingAuthorization.confirm.body',
                        undefined,
                        { plan: planName }
                    )}
                    confirmLabel={t(
                        'account.subscription.mine.pendingAuthorization.confirm.action'
                    )}
                    cancelLabel={t('account.subscription.mine.pendingAuthorization.confirm.keep')}
                    onConfirm={cancelAttempt}
                    onCancel={() => setConfirming(false)}
                />
            )}
        </section>
    );
}
