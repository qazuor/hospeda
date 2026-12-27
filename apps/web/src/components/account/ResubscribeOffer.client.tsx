import type { PricingSituationVertical } from '@repo/schemas';
import { useState } from 'react';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { cancelToResubscribe, type ResubscribeOutcome } from '@/lib/billing/resubscribe';
import { formatSelfCancelDate } from '@/lib/billing/self-cancel';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './PlanChangeOffer.module.css';
import { Alert, Button } from './ui';

/** Props for coming back from a suspended subscription. */
export interface ResubscribeOfferProps {
    readonly subscriptionId: string;
    readonly vertical: PricingSituationVertical;
    /** The localized plan name shown on the card. */
    readonly planName: string;
    /** The plans page of this vertical. */
    readonly plansHref: string;
    readonly locale: SupportedLocale;
}

type Stopped = Exclude<ResubscribeOutcome, { readonly kind: 'READY' }>;

const KEY = 'account.subscription.mine.resubscribe';

/** Ends the suspended subscription and, only when nothing is left live, opens the plans page. */
export function ResubscribeOffer({
    subscriptionId,
    vertical,
    planName,
    plansHref,
    locale
}: ResubscribeOfferProps) {
    const { t } = createTranslations(locale);
    const [step, setStep] = useState<'idle' | 'confirm' | 'pending'>('idle');
    const [stopped, setStopped] = useState<Stopped | null>(null);

    async function confirmResubscribe() {
        setStep('pending');
        setStopped(null);
        const outcome = await cancelToResubscribe({
            api: billingSubscriptionApi,
            subscriptionId,
            vertical
        });
        if (outcome.kind === 'READY') {
            window.location.assign(plansHref);
            return;
        }
        setStopped(outcome);
        setStep('confirm');
    }

    function stoppedText(outcome: Stopped): string {
        const date =
            outcome.kind === 'SERVICE_CONTINUES' && outcome.endsAt
                ? formatSelfCancelDate({ iso: outcome.endsAt, locale })
                : null;
        if (outcome.kind === 'STATE_CHANGED' || (outcome.kind === 'SERVICE_CONTINUES' && !date))
            return t('account.subscription.cancel.stateChanged');
        return t(`${KEY}.stopped.${outcome.kind}`, undefined, { date: date ?? '' });
    }

    if (step === 'idle')
        return (
            <Button
                size="md"
                data-testid="resubscribe-open"
                onClick={() => setStep('confirm')}
            >
                {t('account.subscription.mine.ended.cta')}
            </Button>
        );
    // Only a cancellation that did not happen can be tried again.
    const canConfirm = stopped === null || stopped.kind === 'NOT_CANCELLED';
    return (
        <section
            className={styles.root}
            data-testid="resubscribe"
            data-expanded="true"
            aria-busy={step === 'pending'}
        >
            <div className={styles.panel}>
                {canConfirm && (
                    <>
                        <p>{t(`${KEY}.intro`)}</p>
                        <ol>
                            <li>{t(`${KEY}.stepCancel`, undefined, { plan: planName })}</li>
                            <li>{t(`${KEY}.stepChoose`)}</li>
                        </ol>
                    </>
                )}
                {stopped && (
                    <Alert
                        tone={stopped.kind === 'NOT_CANCELLED' ? 'danger' : 'warning'}
                        locale={locale}
                    >
                        <p data-testid="resubscribe-stopped">{stoppedText(stopped)}</p>
                    </Alert>
                )}
                <div className={styles.actions}>
                    {canConfirm ? (
                        <>
                            <Button
                                size="md"
                                disabled={step === 'pending'}
                                data-testid="resubscribe-confirm"
                                onClick={() => void confirmResubscribe()}
                            >
                                {t(
                                    step === 'pending'
                                        ? 'account.subscription.cancel.pending'
                                        : `${KEY}.confirm`
                                )}
                            </Button>
                            <Button
                                variant="ghost"
                                size="md"
                                disabled={step === 'pending'}
                                onClick={() => {
                                    setStopped(null);
                                    setStep('idle');
                                }}
                            >
                                {t('account.subscription.cancel.back')}
                            </Button>
                        </>
                    ) : (
                        <Button
                            variant="secondary"
                            size="md"
                            onClick={() => window.location.reload()}
                        >
                            {t(`${KEY}.reload`)}
                        </Button>
                    )}
                </div>
            </div>
        </section>
    );
}
