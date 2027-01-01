import { useState } from 'react';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { agreementRefusalKey } from '@/lib/billing/agreement-refusal';
import { parsePausePreview, pauseDate } from '@/lib/billing/pause-offer';
import { scheduleSubscriptionRefresh } from '@/lib/billing/refresh-subscription-card';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './PlanChangeOffer.module.css';
import { SubscriptionActionOffer } from './SubscriptionActionOffer';
import { Alert, Button, Field, Select } from './ui';

type Preview = NonNullable<ReturnType<typeof parsePausePreview>>;
/** Props for the customer pause flow. */
export interface PauseOfferProps {
    readonly subscriptionId: string;
    readonly locale: SupportedLocale;
    readonly vertical?: string;
    /**
     * The subscription is on free months: pausing gives up the ones left (DEC-GRANT-004), so the
     * action is a secondary one that says it.
     */
    readonly forfeitsCourtesy?: boolean;
}

/** Show pause eligibility and all consequences before sending the selected duration. */
export function PauseOffer({
    subscriptionId,
    locale,
    vertical,
    forfeitsCourtesy = false
}: PauseOfferProps) {
    const { t, tPlural } = createTranslations(locale);
    const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'pending' | 'done' | 'error'>(
        'idle'
    );
    const [preview, setPreview] = useState<Preview | null>(null);
    const [months, setMonths] = useState(1);
    const [endAt, setEndAt] = useState('');
    const [errorReason, setErrorReason] = useState<string | null>(null);
    async function open() {
        setErrorReason(null);
        setState('loading');
        try {
            const value = parsePausePreview(
                await billingSubscriptionApi.pausePreview({ subscriptionId })
            );
            if (!value) {
                setState('error');
                return;
            }
            setPreview(value);
            setState('ready');
        } catch {
            setState('error');
        }
    }
    async function applyPause() {
        if (!preview?.offered || !preview.expectedEndAtByMonths[String(months)]) return;
        setState('pending');
        try {
            const result = await billingSubscriptionApi.pause({
                subscriptionId,
                months,
                ...(preview.courtesyForfeit ? { courtesyForfeitConfirmed: true as const } : {})
            });
            if (!result.ok) {
                setErrorReason(result.error.status === 409 ? (result.error.reason ?? null) : null);
                setState('error');
                return;
            }
            setEndAt(result.data.expectedEndAt);
            setState('done');
            scheduleSubscriptionRefresh({});
        } catch {
            setState('error');
        }
    }
    const back = (
        <Button
            variant="ghost"
            size="md"
            data-testid="pause-back"
            onClick={() => setState('idle')}
        >
            {t('account.subscription.mine.planChange.back')}
        </Button>
    );
    const end = preview?.offered ? preview.expectedEndAtByMonths[String(months)] : null;
    return (
        <SubscriptionActionOffer
            testId="pause-offer"
            label={t(
                forfeitsCourtesy
                    ? 'account.subscription.mine.pause.openCourtesy'
                    : 'account.subscription.mine.pause.open'
            )}
            variant={forfeitsCourtesy ? 'ghost' : 'secondary'}
            open={state !== 'idle'}
            canStart={state === 'idle' || state === 'error'}
            onStart={() => void open()}
        >
            {(state === 'loading' || state === 'pending') && (
                <p aria-live="polite">{t('account.subscription.mine.pause.pending')}</p>
            )}
            {state === 'error' && (
                <p role="alert">
                    {agreementRefusalKey({ reason: errorReason })
                        ? t(agreementRefusalKey({ reason: errorReason }) as string)
                        : errorReason && Object.hasOwn(PAUSE_REASON_KEYS, errorReason)
                          ? t(
                                `account.subscription.mine.pause.reason.${errorReason as keyof typeof PAUSE_REASON_KEYS}`
                            )
                          : t('account.subscription.mine.pause.error')}
                </p>
            )}
            {state === 'error' && back}
            {state === 'ready' && preview && !preview.offered && (
                <p data-testid="pause-refusal">
                    {preview.reason === 'COURTESY_IN_FORCE' && preview.courtesyEndsAt
                        ? t('account.subscription.mine.pause.reason.COURTESY_IN_FORCE', undefined, {
                              date: pauseDate(preview.courtesyEndsAt, locale)
                          })
                        : t(
                              agreementRefusalKey({ reason: preview.reason }) ??
                                  `account.subscription.mine.pause.reason.${Object.hasOwn(PAUSE_REASON_KEYS, preview.reason) ? (preview.reason as keyof typeof PAUSE_REASON_KEYS) : 'other'}`
                          )}
                </p>
            )}
            {state === 'ready' && preview && !preview.offered && back}
            {state === 'ready' && preview?.offered && (
                <div className={styles.panel}>
                    {preview.courtesyForfeit && (
                        <p data-testid="pause-courtesy-forfeit">
                            {t('account.subscription.mine.pause.courtesyForfeit', undefined, {
                                date: pauseDate(preview.courtesyForfeit.endsAt, locale)
                            })}
                        </p>
                    )}
                    <Field
                        label={t('account.subscription.mine.pause.months')}
                        locale={locale}
                        id={`pause-months-${subscriptionId}`}
                        className={styles.field}
                    >
                        <Select
                            value={months}
                            onChange={(event) => setMonths(Number(event.target.value))}
                        >
                            {Array.from(
                                { length: preview.months.max - preview.months.min + 1 },
                                (_, i) => i + preview.months.min
                            ).map((value) => (
                                <option
                                    key={value}
                                    value={value}
                                >
                                    {tPlural('account.subscription.mine.pause.monthCount', value, {
                                        count: value
                                    })}
                                </option>
                            ))}
                        </Select>
                    </Field>
                    {end && (
                        <div
                            className={styles.panel}
                            data-testid="pause-confirmation"
                        >
                            <Alert
                                tone="info"
                                locale={locale}
                            >
                                {preview.courtesyForfeit && (
                                    <p>
                                        {t('account.subscription.mine.pause.courtesyConfirmation')}
                                    </p>
                                )}
                                <p>
                                    {t('account.subscription.mine.pause.confirmation', undefined, {
                                        date: pauseDate(end, locale)
                                    })}
                                </p>
                                <p>
                                    {t(
                                        vertical === 'tourist'
                                            ? 'account.subscription.mine.pause.tourist'
                                            : 'account.subscription.mine.pause.listing'
                                    )}
                                </p>
                                {preview.addons.vertical.length > 0 && (
                                    <>
                                        <p>{t('account.subscription.mine.pause.addonsVertical')}</p>
                                        {preview.addons.vertical.map((name) => (
                                            <p key={name}>{name}</p>
                                        ))}
                                    </>
                                )}
                                {preview.addons.account.map((addon) => (
                                    <p key={addon.name}>
                                        {t(
                                            addon.pauses
                                                ? 'account.subscription.mine.pause.addonPauses'
                                                : 'account.subscription.mine.pause.addonContinues',
                                            undefined,
                                            { name: addon.name }
                                        )}
                                    </p>
                                ))}
                            </Alert>
                            <div className={styles.actions}>
                                <Button
                                    size="md"
                                    data-testid={
                                        preview.courtesyForfeit
                                            ? 'pause-confirm-courtesy-forfeit'
                                            : 'pause-confirm-simple'
                                    }
                                    onClick={() => void applyPause()}
                                >
                                    {t('account.subscription.mine.pause.confirm')}
                                </Button>
                                {back}
                            </div>
                        </div>
                    )}
                    {!end && back}
                </div>
            )}
            {state === 'done' && (
                <p role="status">
                    {t('account.subscription.mine.pause.done', undefined, {
                        date: pauseDate(endAt, locale)
                    })}
                </p>
            )}
        </SubscriptionActionOffer>
    );
}
const PAUSE_REASON_KEYS = {
    NOT_PRINCIPAL: true,
    NOT_ACTIVE: true,
    MANUAL_PAYER: true,
    NOT_MONTHLY: true,
    PLAN_DISALLOWS_PAUSE: true,
    MONTHS_OUT_OF_RANGE: true,
    PAUSE_COUNT_EXHAUSTED: true,
    MONTHS_EXHAUSTED: true,
    COURTESY_FORFEIT_NOT_CONFIRMED: true,
    LOST_RACE: true
} as const;
