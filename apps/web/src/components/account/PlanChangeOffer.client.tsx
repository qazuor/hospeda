import type { AccommodationFamily, BillingCycle, PricingSituationVertical } from '@repo/schemas';
import { useId, useState } from 'react';
import { PayerEmailPlusWarning } from '@/components/billing/PayerEmailPlusWarning';
import { RememberedPayerEmailNote } from '@/components/billing/RememberedPayerEmailNote';
import { hasUnitsAtStake, useKeepUnits } from '@/lib/billing/keep-units';
import type { PlanChangeOfferView } from '@/lib/billing/plan-change-cards';
import {
    type CommonPlanCheckout as CommonPlanCheckoutData,
    loadPlanChangeChoices,
    type PlanChangeChoice,
    parsePayerEmail,
    submitPlanChange
} from '@/lib/billing/plan-change-offer';
import { scheduleSubscriptionRefresh } from '@/lib/billing/refresh-subscription-card';
import { SIGNUP_CYCLE_LABEL_KEY } from '@/lib/billing/signup-checkout';
import { buildUnitFitCopy } from '@/lib/billing/unit-fit';
import { loadUnitUsage, type UnitUsage } from '@/lib/billing/unit-usage';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { CommonPlanCheckout } from './CommonPlanCheckout.client';
import { KeepUnitsSelector } from './KeepUnitsSelector.client';
import { PlanChangeCards } from './PlanChangeCards';
import styles from './PlanChangeOffer.module.css';
import { PlanChangePreview } from './PlanChangePreview.client';
import { SubscriptionActionOffer } from './SubscriptionActionOffer';
import { Alert, Button, Field, TextInput } from './ui';

/** Props for the owner-facing plan-change offer. */
export interface PlanChangeOfferProps {
    readonly subscriptionId: string;
    readonly vertical: PricingSituationVertical;
    readonly locale: SupportedLocale;
    readonly promo?: boolean;
    readonly courtesyMonths?: number;
    /** The part of them running now: a monthly plan keeps these, not a balance still deferred. */
    readonly liveCourtesyMonths?: number;
}

/** The «Cambiar de plan» offer: a period selector, one card per plan, then the confirmation. */
export function PlanChangeOffer({
    subscriptionId,
    vertical,
    locale,
    promo = false,
    courtesyMonths = 0,
    liveCourtesyMonths = 0
}: PlanChangeOfferProps) {
    const { t, tPlural } = createTranslations(locale);
    const [state, setState] = useState<
        'closed' | 'loading' | 'choices' | 'confirm' | 'pending' | 'checkout' | 'done' | 'error'
    >('closed');
    // HOS-55: what the owner sees before leaving to Mercado Pago from a common plan.
    const [checkout, setCheckout] = useState<CommonPlanCheckoutData | null>(null);
    const [view, setView] = useState<PlanChangeOfferView | null>(null);
    const [cycle, setCycle] = useState<BillingCycle>('monthly');
    // HOS-55: what the owner loaded, and the family of plans on screen.
    const [usage, setUsage] = useState<UnitUsage | null>(null);
    const [family, setFamily] = useState<AccommodationFamily>('SINGLE');
    const [selected, setSelected] = useState<PlanChangeChoice | null>(null);
    const [message, setMessage] = useState('');
    const [applied, setApplied] = useState(false);
    // HOS-55: which units stay published, and why the server refused a choice.
    const keep = useKeepUnits();
    const [refusal, setRefusal] = useState('');
    // The server already knows it is too close to the next charge: there is nothing to confirm.
    const [isTooLate, setIsTooLate] = useState(false);
    const plusWarningId = useId();
    const [payerEmail, setPayerEmail] = useState('');
    const [payerEmailError, setPayerEmailError] = useState(false);
    // HOS-2616: the field fell back to the remembered email, so a note explains it.
    const [usingRememberedEmail, setUsingRememberedEmail] = useState(false);

    async function open() {
        setState('loading');
        keep.clear();
        setRefusal('');
        const [loaded, loadedUsage] = await Promise.all([
            loadPlanChangeChoices({ subscriptionId, vertical, locale }),
            vertical === 'accommodation' ? loadUnitUsage() : null
        ]);
        if (!loaded || loaded.view.cycles.length === 0) {
            setState('error');
            return;
        }
        setView(loaded.view);
        setCycle(loaded.view.defaultCycle);
        setUsage(loadedUsage);
        setFamily(
            loadedUsage?.mainFamily ??
                loaded.view.plans.find((plan) => plan.isCurrentPlan)?.family ??
                'SINGLE'
        );
        setPayerEmail(loaded.declaredPayerEmail);
        setUsingRememberedEmail(loaded.payerEmailRemembered);
        setState('choices');
    }

    async function submitSelectedPlanChange() {
        if (!selected) return;
        const email = parsePayerEmail({ value: payerEmail });
        if (!email) {
            setPayerEmailError(true);
            return;
        }
        setPayerEmailError(false);
        setRefusal('');
        setState('pending');
        const result = await submitPlanChange({
            subscriptionId,
            billingOptionId: selected.id,
            payerEmail: email,
            keepSelection: keep.selection,
            locale
        });
        if (result.kind === 'redirect') {
            window.location.assign(result.checkoutUrl);
            return;
        }
        if (result.kind === 'commonPlanCheckout') {
            setCheckout(result.checkout);
            setState('checkout');
            return;
        }
        if (result.invalidSelection) {
            setRefusal(result.message);
            keep.reload();
            setState('confirm');
            return;
        }
        setMessage(result.message);
        setApplied(result.applied);
        setState('done');
        // The server-rendered card names the queued plan and offers to undo it.
        if (result.applied) scheduleSubscriptionRefresh({});
    }

    const selectedPlan = view?.plans.find((plan) =>
        Object.values(plan.options).some((option) => option?.id === selected?.id)
    );
    const reductions = selectedPlan?.reductions ?? [];
    // Another period of the same plan changes nothing for the units.
    const unitDetails =
        selectedPlan && !selectedPlan.isCurrentPlan
            ? (buildUnitFitCopy({ usage, limits: selectedPlan.limits, locale })?.details ?? [])
            : [];
    // With units, confirming waits for the list: the choice is made before asking.
    const currentFamily = view?.plans.find((plan) => plan.isCurrentPlan)?.family;
    const isTargetForUnits = selectedPlan !== undefined && selectedPlan.family !== 'SINGLE';
    const unitsAtStake = hasUnitsAtStake({
        isAccommodation: vertical === 'accommodation',
        usage,
        currentFamily,
        isTargetForUnits
    });
    const isFromCommonPlan = currentFamily === 'SINGLE' && isTargetForUnits;
    const isWaitingForUnits = unitsAtStake && !keep.isRead;
    return (
        <SubscriptionActionOffer
            testId="plan-change-offer"
            label={t('account.subscription.mine.planChange.open')}
            open={state !== 'closed'}
            canStart={state === 'closed' || state === 'error' || (state === 'done' && !applied)}
            onStart={() => void open()}
        >
            {state === 'loading' && (
                <p aria-live="polite">{t('account.subscription.mine.planChange.loading')}</p>
            )}
            {state === 'choices' && view && (
                <div className={styles.panel}>
                    <h4>{t('account.subscription.mine.planChange.heading')}</h4>
                    <PlanChangeCards
                        plans={view.plans}
                        family={family}
                        onFamilyChange={setFamily}
                        cycle={cycle}
                        onCycleChange={setCycle}
                        usage={usage}
                        locale={locale}
                        onChoose={(choice) => {
                            setSelected(choice);
                            keep.reset();
                            setRefusal('');
                            setState('confirm');
                        }}
                    />
                    <div className={styles.actions}>
                        <Button
                            variant="ghost"
                            size="md"
                            onClick={() => setState('closed')}
                        >
                            {t('account.subscription.mine.planChange.back')}
                        </Button>
                    </div>
                </div>
            )}
            {state === 'confirm' && selected && (
                <div className={styles.panel}>
                    <h4>{t('account.subscription.mine.planChange.confirmHeading')}</h4>
                    <p>{selected.label}</p>
                    <Alert
                        tone="info"
                        locale={locale}
                    >
                        <PlanChangePreview
                            subscriptionId={subscriptionId}
                            billingOptionId={selected.id}
                            planName={selected.planName}
                            cycleLabel={t(SIGNUP_CYCLE_LABEL_KEY[selected.cycle])}
                            locale={locale}
                            keep={keep}
                            isFromCommonPlan={isFromCommonPlan}
                            keptCourtesyMonths={
                                selected.cycle === 'monthly' ? liveCourtesyMonths : 0
                            }
                            onTooLate={setIsTooLate}
                        />
                        {!isTooLate && selected.action === 'changePeriod' && (
                            <p data-testid="plan-change-period-notice">
                                {t(
                                    'account.subscription.mine.planChange.confirmPeriodChange',
                                    undefined,
                                    {
                                        plan: selected.planName,
                                        period: t(
                                            `account.subscription.mine.planChange.periodAdverb.${selected.cycle}`
                                        )
                                    }
                                )}
                            </p>
                        )}
                    </Alert>
                    {!isTooLate && (
                        <>
                            {unitDetails.length > 0 && (
                                <Alert
                                    tone="warning"
                                    locale={locale}
                                >
                                    {unitDetails.map((detail) => (
                                        <p
                                            key={detail}
                                            data-testid="plan-change-units"
                                        >
                                            {detail}
                                        </p>
                                    ))}
                                </Alert>
                            )}
                            {refusal && (
                                <p
                                    role="alert"
                                    data-testid="plan-change-selection-refused"
                                >
                                    {refusal}
                                </p>
                            )}
                            <KeepUnitsSelector
                                keep={keep}
                                locale={locale}
                                isRequired={unitsAtStake}
                            />
                            {reductions.length > 0 && (
                                <div data-testid="plan-change-reductions">
                                    <p>
                                        {t(
                                            'account.subscription.mine.planChange.preview.reductionsHeading',
                                            undefined,
                                            { plan: selected.planName }
                                        )}
                                    </p>
                                    <ul className={styles.items}>
                                        {reductions.map((line) => (
                                            <li key={line}>{line}</li>
                                        ))}
                                    </ul>
                                </div>
                            )}
                            {usingRememberedEmail ? (
                                <RememberedPayerEmailNote
                                    locale={locale}
                                    email={payerEmail}
                                    onChange={() => setUsingRememberedEmail(false)}
                                />
                            ) : (
                                <Field
                                    label={t(
                                        'account.subscription.mine.planChange.payerEmailLabel'
                                    )}
                                    locale={locale}
                                    hint={t('account.subscription.mine.planChange.payerEmailHint')}
                                    error={
                                        payerEmailError ? (
                                            <span data-testid="plan-change-payer-email-error">
                                                {t(
                                                    'account.subscription.mine.planChange.payerEmailInvalid'
                                                )}
                                            </span>
                                        ) : undefined
                                    }
                                    className={styles.field}
                                    required
                                >
                                    <TextInput
                                        type="email"
                                        name="payerEmail"
                                        autoComplete="email"
                                        value={payerEmail}
                                        aria-describedby={plusWarningId}
                                        data-testid="plan-change-payer-email"
                                        onChange={(event) => setPayerEmail(event.target.value)}
                                    />
                                </Field>
                            )}
                            {!usingRememberedEmail && (
                                <PayerEmailPlusWarning
                                    id={plusWarningId}
                                    locale={locale}
                                    value={payerEmail}
                                    testId="plan-change-payer-email-plus-warning"
                                />
                            )}
                            {promo && (
                                <Alert
                                    tone="warning"
                                    locale={locale}
                                >
                                    <p data-testid="plan-change-promo-warning">
                                        {t('account.subscription.mine.planChange.promoLost')}
                                    </p>
                                </Alert>
                            )}
                            {selected.cycle !== 'monthly' && courtesyMonths > 0 && (
                                <Alert
                                    tone="warning"
                                    locale={locale}
                                >
                                    <p data-testid="plan-change-courtesy-warning">
                                        {tPlural(
                                            'account.subscription.mine.planChange.courtesyLost',
                                            courtesyMonths,
                                            { count: courtesyMonths }
                                        )}
                                    </p>
                                </Alert>
                            )}
                        </>
                    )}
                    <div className={styles.actions}>
                        {!isTooLate && (
                            <Button
                                size="md"
                                disabled={isWaitingForUnits}
                                onClick={() => void submitSelectedPlanChange()}
                            >
                                {t('account.subscription.mine.planChange.confirm')}
                            </Button>
                        )}
                        <Button
                            variant="ghost"
                            size="md"
                            onClick={() => setState('choices')}
                        >
                            {t('account.subscription.mine.planChange.back')}
                        </Button>
                    </div>
                </div>
            )}
            {state === 'pending' && (
                <p aria-live="polite">{t('account.subscription.mine.planChange.pending')}</p>
            )}
            {state === 'checkout' && checkout && (
                <CommonPlanCheckout
                    checkout={checkout}
                    locale={locale}
                />
            )}
            {state === 'done' && (
                <p
                    role="status"
                    data-testid="plan-change-result"
                >
                    {message}
                </p>
            )}
            {state === 'error' && (
                <p role="alert">{t('account.subscription.mine.planChange.error')}</p>
            )}
        </SubscriptionActionOffer>
    );
}
