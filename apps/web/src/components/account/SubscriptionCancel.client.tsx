import { CancellationReasonEnum } from '@repo/schemas';
import { useState } from 'react';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { agreementRefusalKey } from '@/lib/billing/agreement-refusal';
import { scheduleSubscriptionRefresh } from '@/lib/billing/refresh-subscription-card';
import {
    ADDON_LINE_KEY,
    END_LINE_KEY,
    formatSelfCancelDate,
    parseCancellationPreview
} from '@/lib/billing/self-cancel';
import { formatPrice } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './SubscriptionCancel.module.css';
import { Alert, Button, Field, Select } from './ui';

type Preview = Exclude<ReturnType<typeof parseCancellationPreview>, null>;
type State =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'loadError'
    | 'pending'
    | 'done'
    | 'actError'
    | 'stateChanged';
/** Props of the inline cancellation flow. */
export interface SubscriptionCancelProps {
    /** The subscription being cancelled. */
    readonly subscriptionId: string;
    /** Page locale. */
    readonly locale: SupportedLocale;
    /** The localized plan name shown on the card. */
    readonly planName: string;
    /** The localized vertical label shown on the card. */
    readonly verticalLabel: string;
    /** Agreement wording; the shared preview and cancellation still target the payer. */
    readonly agreement?: boolean;
}

/** Inline cancellation flow; confirmation presents consequences and fails closed without a valid preview. */
export function SubscriptionCancel({
    subscriptionId,
    locale,
    planName,
    verticalLabel,
    agreement = false
}: SubscriptionCancelProps) {
    const { t } = createTranslations(locale);
    const [state, setState] = useState<State>('idle');
    const [preview, setPreview] = useState<Preview | null>(null);
    const [endDate, setEndDate] = useState<string | null>(null);
    const [refusalKey, setRefusalKey] = useState<string | null>(null);
    const [reason, setReason] = useState<CancellationReasonEnum | ''>('');
    const headingId = `self-cancel-heading-${subscriptionId}`;

    async function loadPreview() {
        setState('loading');
        try {
            const parsed = parseCancellationPreview({
                result: await billingSubscriptionApi.cancellationPreview({ subscriptionId })
            });
            if (!parsed) {
                setState('loadError');
                return;
            }
            setPreview(parsed);
            setState('ready');
        } catch {
            setState('loadError');
        }
    }
    async function confirmCancellation() {
        if (!preview || preview.origin === 'CANCEL_SCHEDULED') return;
        setState('pending');
        try {
            const result = await billingSubscriptionApi.cancel({
                subscriptionId,
                ...(reason ? { reason } : {})
            });
            if (!result.ok) {
                const refusal = agreementRefusalKey({ reason: result.error?.reason });
                setRefusalKey(refusal);
                if (refusal) setState('actError');
                else setState(result.error?.status === 409 ? 'stateChanged' : 'actError');
                return;
            }
            const parsed = result.data;
            setEndDate(
                preview.origin === 'ACTIVE' && parsed.serviceEndsAt
                    ? formatSelfCancelDate({ iso: parsed.serviceEndsAt, locale })
                    : null
            );
            setState('done');
            scheduleSubscriptionRefresh({});
        } catch {
            setState('actError');
        }
    }
    const dateFor = (iso: string) => formatSelfCancelDate({ iso, locale }) ?? '';
    const endLine = (value: Preview) => {
        switch (value.origin) {
            case 'ACTIVE':
                return t(END_LINE_KEY.ACTIVE, undefined, { date: dateFor(value.serviceEndsAt) });
            case 'GRACE_PERIOD':
                if (agreement) return t('billing.agreements.cancel.endsNow');
                return t(END_LINE_KEY.GRACE_PERIOD, undefined, {
                    date: dateFor(value.graceEndsAt)
                });
            case 'SUSPENDED':
                if (agreement) return t('billing.agreements.cancel.endsNow');
                return t(END_LINE_KEY.SUSPENDED);
            case 'CANCEL_SCHEDULED':
                return t('account.subscription.mine.scheduledUntil', undefined, {
                    date: dateFor(value.serviceEndsAt)
                });
        }
    };
    if (state === 'idle')
        return (
            <Button
                variant="danger-ghost"
                size="md"
                data-testid="self-cancel-open"
                onClick={() => void loadPreview()}
            >
                {t(
                    agreement
                        ? 'billing.agreements.cancel.open'
                        : 'account.subscription.cancel.open'
                )}
            </Button>
        );
    if (state === 'loading' || state === 'pending')
        return (
            <div
                className={styles.flow}
                aria-busy="true"
                data-expanded="true"
            >
                <p>{t('account.subscription.cancel.pending')}</p>
                <div className={styles.actions}>
                    <Button
                        variant="danger"
                        size="md"
                        disabled
                    >
                        {t('account.subscription.cancel.confirm')}
                    </Button>
                    <Button
                        variant="ghost"
                        size="md"
                        disabled
                    >
                        {t('account.subscription.cancel.back')}
                    </Button>
                </div>
            </div>
        );
    if (state === 'done')
        return (
            <p
                className={styles.note}
                data-testid="self-cancel-done"
                data-expanded="true"
            >
                {endDate
                    ? t('account.subscription.cancel.doneScheduled', undefined, { date: endDate })
                    : t('account.subscription.cancel.doneEnded')}
            </p>
        );
    if (state === 'stateChanged')
        return (
            <div
                role="alert"
                data-expanded="true"
            >
                {t('account.subscription.cancel.stateChanged')}
            </div>
        );
    if (state === 'actError')
        return (
            <div
                role="alert"
                className={styles.flow}
                data-expanded="true"
            >
                <p>{t(refusalKey ?? 'account.subscription.cancel.actError')}</p>
                <div className={styles.actions}>
                    <Button
                        variant="danger"
                        size="md"
                        onClick={() => void confirmCancellation()}
                    >
                        {t('account.subscription.cancel.retry')}
                    </Button>
                </div>
            </div>
        );
    if (state === 'loadError')
        return (
            <div
                role="alert"
                className={styles.flow}
                data-expanded="true"
            >
                <p>{t('account.subscription.cancel.loadError')}</p>
                <div className={styles.actions}>
                    <Button
                        variant="secondary"
                        size="md"
                        onClick={() => void loadPreview()}
                    >
                        {t('account.subscription.cancel.retry')}
                    </Button>
                    <Button
                        variant="ghost"
                        size="md"
                        onClick={() => setState('idle')}
                    >
                        {t('account.subscription.cancel.back')}
                    </Button>
                </div>
            </div>
        );
    if (!preview) return null;
    return (
        <section
            className={styles.flow}
            aria-labelledby={headingId}
            data-expanded="true"
        >
            <h4
                id={headingId}
                className={styles.heading}
                data-testid="self-cancel-heading"
            >
                {t(
                    agreement
                        ? 'billing.agreements.cancel.heading'
                        : 'account.subscription.cancel.heading',
                    undefined,
                    {
                        plan: planName,
                        vertical: verticalLabel
                    }
                )}
            </h4>
            <Alert
                tone="warning"
                locale={locale}
            >
                <p data-testid="self-cancel-end">{endLine(preview)}</p>
                {agreement && <p>{t('billing.agreements.cancel.allPlans')}</p>}
                <p>{t('account.subscription.cancel.noMoreCharges')}</p>
            </Alert>
            {preview.origin === 'CANCEL_SCHEDULED' ? null : (
                <Field
                    label={t('account.subscription.cancel.reason.label')}
                    locale={locale}
                    id={`${headingId}-reason`}
                    className={styles.reason}
                >
                    <Select
                        value={reason}
                        onChange={(event) =>
                            setReason(event.target.value as CancellationReasonEnum | '')
                        }
                        data-testid="self-cancel-reason"
                    >
                        <option value="">{t('account.subscription.cancel.reason.none')}</option>
                        {Object.values(CancellationReasonEnum).map((value) => (
                            <option
                                key={value}
                                value={value}
                            >
                                {t(`account.subscription.cancel.reason.${value}`)}
                            </option>
                        ))}
                    </Select>
                </Field>
            )}
            {preview.addons.length > 0 && (
                <>
                    <h3>{t('account.subscription.cancel.addonsTitle')}</h3>
                    <ul>
                        {preview.addons.map((addon) => {
                            const cycle = t(`listing.owner.purgeAddons.cycle.${addon.cycle}`);
                            const price = formatPrice({
                                amount: addon.price / 100,
                                currency: addon.currency,
                                locale,
                                showDecimals: true
                            });
                            const key = ADDON_LINE_KEY[addon.whenOff];
                            const text =
                                addon.whenOff === 'CHARGE_CUT_TODAY' ||
                                addon.whenOff === 'AT_SERVICE_END'
                                    ? t(key, undefined, {
                                          name: addon.name,
                                          price,
                                          cycle,
                                          date: dateFor(
                                              preview.origin === 'ACTIVE' ||
                                                  preview.origin === 'CANCEL_SCHEDULED'
                                                  ? preview.serviceEndsAt
                                                  : preview.origin === 'GRACE_PERIOD'
                                                    ? preview.graceEndsAt
                                                    : new Date().toISOString()
                                          )
                                      })
                                    : t(key, undefined, { name: addon.name, price, cycle });
                            return <li key={addon.addonInstanceId}>{text}</li>;
                        })}
                    </ul>
                    <p>{t('account.subscription.cancel.addonsComeBack')}</p>
                </>
            )}
            <div className={styles.actions}>
                {preview.origin === 'CANCEL_SCHEDULED' ? (
                    <p>{endLine(preview)}</p>
                ) : (
                    <Button
                        variant="danger"
                        size="md"
                        data-testid="self-cancel-confirm"
                        aria-describedby={headingId}
                        onClick={() => void confirmCancellation()}
                    >
                        {t('account.subscription.cancel.confirm')}
                    </Button>
                )}
                <Button
                    variant="ghost"
                    size="md"
                    onClick={() => setState('idle')}
                >
                    {t('account.subscription.cancel.back')}
                </Button>
            </div>
        </section>
    );
}
