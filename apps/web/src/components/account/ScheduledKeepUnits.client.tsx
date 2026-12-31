import { useState } from 'react';
import { useKeepUnits } from '@/lib/billing/keep-units';
import { loadDeclaredPayerEmail, submitPlanChange } from '@/lib/billing/plan-change-offer';
import { scheduleSubscriptionRefresh } from '@/lib/billing/refresh-subscription-card';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { KeepUnitsSelector } from './KeepUnitsSelector.client';
import styles from './PlanChangeOffer.module.css';
import { readPlanChangePreview, toKeepUnitsList } from './PlanChangePreview.client';
import { SubscriptionActionOffer } from './SubscriptionActionOffer';
import { Button } from './ui';

const ROOT = 'account.subscription.mine.planChange';

/** Props of {@link ScheduledKeepUnits}. */
export interface ScheduledKeepUnitsProps {
    readonly subscriptionId: string;
    /** The option of the queued change, asked for again with the new choice. */
    readonly billingOptionId: string;
    /** The date of the queued change the page shows; the choice is saved only on that one. */
    readonly effectiveAt: string;
    /** Sent as the payer email the request requires when the subscription declared none. */
    readonly accountEmail: string;
    readonly locale: SupportedLocale;
}

/** Change which units stay published while a downgrade is still waiting for its date (HOS-55). */
export function ScheduledKeepUnits({
    subscriptionId,
    billingOptionId,
    effectiveAt,
    accountEmail,
    locale
}: ScheduledKeepUnitsProps) {
    const { t } = createTranslations(locale);
    const keep = useKeepUnits();
    const [state, setState] = useState<'idle' | 'loading' | 'choosing' | 'saving' | 'done'>('idle');
    const [message, setMessage] = useState('');
    const [refusal, setRefusal] = useState('');

    /** Reads the list; a change that can no longer take a choice says so. */
    async function load() {
        const preview = await readPlanChangePreview({ subscriptionId, billingOptionId });
        const list = toKeepUnitsList({ preview });
        keep.receive(list);
        if (!preview || (preview.outcome === 'DOWNGRADE' && list?.choices.length)) {
            setState('choosing');
            return;
        }
        setMessage(
            t(
                preview.outcome === 'UNAVAILABLE'
                    ? `${ROOT}.keepUnits.error`
                    : `${ROOT}.keepUnits.nothing`
            )
        );
        setState('done');
    }

    async function open() {
        setState('loading');
        setRefusal('');
        keep.clear();
        await load();
    }

    async function retry() {
        keep.reset();
        await load();
    }

    async function save() {
        setState('saving');
        setRefusal('');
        const declared = await loadDeclaredPayerEmail({ subscriptionId }).catch(() => '');
        const result = await submitPlanChange({
            subscriptionId,
            billingOptionId,
            payerEmail: declared || accountEmail,
            keepSelection: keep.selection,
            expectQueuedChange: { effectiveAt },
            locale
        });
        if (result.kind === 'redirect') {
            window.location.assign(result.checkoutUrl);
            return;
        }
        // Saving on a queued change never opens a checkout; if one is open, the card says so.
        if (result.kind === 'commonPlanCheckout') {
            scheduleSubscriptionRefresh({ delayMs: 0 });
            return;
        }
        if (result.invalidSelection) {
            setRefusal(result.message);
            keep.reload();
            await load();
            return;
        }
        setMessage(result.applied ? t(`${ROOT}.keepUnits.saved`) : result.message);
        setState('done');
        // A conflict means the card is out of date too: read the state again.
        if (result.applied || result.conflict) scheduleSubscriptionRefresh({});
    }

    return (
        <SubscriptionActionOffer
            testId="scheduled-keep-units"
            label={t(`${ROOT}.keepUnits.open`)}
            open={state !== 'idle'}
            canStart={state === 'idle' || state === 'done'}
            onStart={() => void open()}
        >
            {state === 'loading' && <p aria-live="polite">{t(`${ROOT}.preview.loading`)}</p>}
            {(state === 'choosing' || state === 'saving') && (
                <div className={styles.panel}>
                    {refusal && <p role="alert">{refusal}</p>}
                    <KeepUnitsSelector
                        keep={keep}
                        locale={locale}
                        isRequired
                        disabled={state === 'saving'}
                        onRetry={() => void retry()}
                    />
                    <div className={styles.actions}>
                        <Button
                            size="md"
                            disabled={state === 'saving' || !keep.isRead}
                            onClick={() => void save()}
                        >
                            {t(
                                state === 'saving'
                                    ? `${ROOT}.keepUnits.saving`
                                    : `${ROOT}.keepUnits.save`
                            )}
                        </Button>
                        <Button
                            variant="ghost"
                            size="md"
                            disabled={state === 'saving'}
                            onClick={() => setState('idle')}
                        >
                            {t(`${ROOT}.back`)}
                        </Button>
                    </div>
                </div>
            )}
            {state === 'done' && <p role="status">{message}</p>}
        </SubscriptionActionOffer>
    );
}
