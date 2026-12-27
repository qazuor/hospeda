import { useState } from 'react';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { scheduleSubscriptionRefresh } from '@/lib/billing/refresh-subscription-card';
import { undoScheduledPlanChange } from '@/lib/billing/undo-scheduled-change';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './PlanChangeOffer.module.css';
import { Button } from './ui';

/** Props for taking back a queued plan change. */
export interface ScheduledChangeUndoProps {
    readonly subscriptionId: string;
    /** Sent as the payer email the request requires when the subscription declared none. */
    readonly accountEmail: string;
    /** The plan they keep, its formatted price and cycle, and the plan they no longer move to. */
    readonly currentPlan: string;
    readonly amount: string;
    readonly cycleLabel: string;
    readonly targetPlan: string;
    readonly locale: SupportedLocale;
}

/** Take back a plan change that has not started yet, after confirming what stays. */
export function ScheduledChangeUndo({
    subscriptionId,
    accountEmail,
    currentPlan,
    amount,
    cycleLabel,
    targetPlan,
    locale
}: ScheduledChangeUndoProps) {
    const { t } = createTranslations(locale);
    const [state, setState] = useState<
        'idle' | 'confirm' | 'pending' | 'done' | 'tooLate' | 'error'
    >('idle');

    async function undo() {
        setState('pending');
        const { undone, tooLate } = await undoScheduledPlanChange({
            api: billingSubscriptionApi,
            subscriptionId,
            accountEmail
        });
        setState(undone ? 'done' : tooLate ? 'tooLate' : 'error');
        if (undone || tooLate) scheduleSubscriptionRefresh({});
    }

    return (
        <section
            className={styles.root}
            data-testid="scheduled-change-undo"
            data-expanded={state === 'idle' ? undefined : 'true'}
        >
            {state === 'idle' && (
                <Button
                    variant="secondary"
                    size="md"
                    onClick={() => setState('confirm')}
                >
                    {t('account.subscription.mine.planChange.undo.open')}
                </Button>
            )}
            {(state === 'confirm' || state === 'pending') && (
                <div className={styles.panel}>
                    <p>
                        {t('account.subscription.mine.planChange.undo.confirmation', undefined, {
                            plan: currentPlan,
                            amount,
                            cycle: cycleLabel,
                            target: targetPlan
                        })}
                    </p>
                    <div className={styles.actions}>
                        <Button
                            size="md"
                            disabled={state === 'pending'}
                            onClick={() => void undo()}
                        >
                            {t(
                                state === 'pending'
                                    ? 'account.subscription.mine.planChange.cancellingCheckout'
                                    : 'account.subscription.mine.planChange.undo.confirm'
                            )}
                        </Button>
                        <Button
                            variant="ghost"
                            size="md"
                            disabled={state === 'pending'}
                            onClick={() => setState('idle')}
                        >
                            {t('account.subscription.mine.planChange.back')}
                        </Button>
                    </div>
                </div>
            )}
            {state === 'error' && (
                <p role="alert">{t('account.subscription.mine.planChange.cancelCheckoutError')}</p>
            )}
            {state === 'tooLate' && (
                <p role="alert">{t('account.subscription.mine.planChange.undo.tooLate')}</p>
            )}
            {state === 'done' && (
                <p role="status">{t('account.subscription.mine.planChange.regret')}</p>
            )}
        </section>
    );
}
