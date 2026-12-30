import type { BillingCycle, PricingSituationVertical } from '@repo/schemas';
import { useEffect, useId, useState } from 'react';
import { AgreementPricingNotice } from '@/components/billing/AgreementPricingNotice';
import { PayerEmailPlusWarning } from '@/components/billing/PayerEmailPlusWarning';
import { RememberedPayerEmailNote } from '@/components/billing/RememberedPayerEmailNote';
import type { PlanChangeOfferView, PlanChangePlan } from '@/lib/billing/plan-change-cards';
import {
    loadPlanChangeChoices,
    type PlanChangeChoice,
    parsePayerEmail,
    submitPlanChange
} from '@/lib/billing/plan-change-offer';
import { loadPricingSituation } from '@/lib/billing/pricing-situation';
import { scheduleSubscriptionRefresh } from '@/lib/billing/refresh-subscription-card';
import { SIGNUP_CYCLE_LABEL_KEY } from '@/lib/billing/signup-checkout';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './PlanChangeOffer.module.css';
import { PlanChangePreview } from './PlanChangePreview.client';
import { SubscriptionActionOffer } from './SubscriptionActionOffer';
import { Alert, Button, Disclosure, Field, StatusPill, Tabs, TextInput } from './ui';

/** Props for the owner-facing plan-change offer. */
export interface PlanChangeOfferProps {
    readonly subscriptionId: string;
    readonly vertical: PricingSituationVertical;
    readonly locale: SupportedLocale;
    readonly promo?: boolean;
    readonly courtesyMonths?: number;
}

/** The «Cambiar de plan» offer: a period selector, one card per plan, then the confirmation. */
export function PlanChangeOffer({
    subscriptionId,
    vertical,
    locale,
    promo = false,
    courtesyMonths = 0
}: PlanChangeOfferProps) {
    const { t, tPlural } = createTranslations(locale);
    const [state, setState] = useState<
        'closed' | 'loading' | 'choices' | 'confirm' | 'pending' | 'done' | 'error'
    >('closed');
    const [view, setView] = useState<PlanChangeOfferView | null>(null);
    const [cycle, setCycle] = useState<BillingCycle>('monthly');
    const [selected, setSelected] = useState<PlanChangeChoice | null>(null);
    const [message, setMessage] = useState('');
    const [applied, setApplied] = useState(false);
    const plusWarningId = useId();
    const [payerEmail, setPayerEmail] = useState('');
    const [payerEmailError, setPayerEmailError] = useState(false);
    // HOS-2616: the field fell back to the remembered email, so a note explains it.
    const [usingRememberedEmail, setUsingRememberedEmail] = useState(false);
    const [situation, setSituation] = useState<Awaited<
        ReturnType<typeof loadPricingSituation>
    > | null>(null);
    useEffect(() => {
        let active = true;
        setSituation(null);
        void loadPricingSituation({ vertical }).then((result) => {
            if (active) setSituation(result);
        });
        return () => {
            active = false;
        };
    }, [vertical]);

    async function open() {
        setState('loading');
        const loaded = await loadPlanChangeChoices({ subscriptionId, vertical, locale });
        if (!loaded || loaded.view.cycles.length === 0) {
            setState('error');
            return;
        }
        setView(loaded.view);
        setCycle(loaded.view.defaultCycle);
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
        setState('pending');
        const result = await submitPlanChange({
            subscriptionId,
            billingOptionId: selected.id,
            payerEmail: email,
            locale
        });
        if (result.kind === 'redirect') {
            window.location.assign(result.checkoutUrl);
            return;
        }
        setMessage(result.message);
        setApplied(result.applied);
        setState('done');
        // The server-rendered card names the queued plan and offers to undo it.
        if (result.applied) scheduleSubscriptionRefresh({});
    }

    const reductions =
        view?.plans.find((plan) =>
            Object.values(plan.options).some((option) => option?.id === selected?.id)
        )?.reductions ?? [];
    if (!situation) return null;
    if (situation.ok && situation.data.situation === 'AGREEMENT')
        return (
            <AgreementPricingNotice
                {...situation.data}
                locale={locale}
            />
        );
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
                    <Tabs
                        variant="segmented"
                        ariaLabel={t('account.subscription.mine.planChange.periodAriaLabel')}
                        value={cycle}
                        onValueChange={(next) => setCycle(next as BillingCycle)}
                        items={view.cycles.map((entry) => ({
                            id: entry,
                            label: t(`account.subscription.mine.planChange.period.${entry}`),
                            panel:
                                entry === cycle ? (
                                    <div
                                        data-testid="plan-change-options"
                                        className={styles.cards}
                                    >
                                        {view.plans.map((plan) => (
                                            <PlanCard
                                                key={plan.slug}
                                                plan={plan}
                                                cycle={cycle}
                                                locale={locale}
                                                onChoose={(choice) => {
                                                    setSelected(choice);
                                                    setState('confirm');
                                                }}
                                            />
                                        ))}
                                    </div>
                                ) : null
                        }))}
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
                        />
                        {selected.action === 'changePeriod' && (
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
                            label={t('account.subscription.mine.planChange.payerEmailLabel')}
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
                    <div className={styles.actions}>
                        <Button
                            size="md"
                            onClick={() => void submitSelectedPlanChange()}
                        >
                            {t('account.subscription.mine.planChange.confirm')}
                        </Button>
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

/** One plan: name, price for the selected period, what it includes, and the choose action. */
function PlanCard({
    plan,
    cycle,
    locale,
    onChoose
}: {
    readonly plan: PlanChangePlan;
    readonly cycle: BillingCycle;
    readonly locale: SupportedLocale;
    readonly onChoose: (choice: PlanChangeChoice) => void;
}) {
    const { t } = createTranslations(locale);
    const option = plan.options[cycle];
    // A plan not sold in this period has no price to show: it does not get a card here.
    if (!option) return null;
    const cycleLabel = t(SIGNUP_CYCLE_LABEL_KEY[cycle]);
    const seeAll = t('pricing.seeAll').replace('{count}', String(plan.hidden.length));
    return (
        <article
            className={styles.card}
            data-testid="plan-change-card"
            data-plan-slug={plan.slug}
            data-current={option.isCurrent ? 'true' : undefined}
        >
            <header className={styles.cardHeader}>
                <h5 className={styles.cardName}>{plan.name}</h5>
                {option.isCurrent && (
                    <StatusPill tone="plan">
                        {t('account.subscription.mine.planChange.currentPlan')}
                    </StatusPill>
                )}
            </header>
            <p className={styles.cardPrice}>
                <strong data-testid="plan-change-price">{option.priceText}</strong>{' '}
                <span>{cycleLabel}</span>
            </p>
            <p className={styles.cardIncludes}>{t('pricing.includesAll')}</p>
            <PlanItems items={plan.visible} />
            {plan.hidden.length > 0 && (
                <Disclosure summary={seeAll}>
                    <PlanItems items={plan.hidden} />
                </Disclosure>
            )}
            {option.action === 'changePeriod' && plan.currentCycle && (
                <p
                    className={styles.cardIncludes}
                    data-testid="plan-change-current-note"
                >
                    {t('account.subscription.mine.planChange.currentPlanBilled', undefined, {
                        period: t(
                            `account.subscription.mine.planChange.periodAdverb.${plan.currentCycle}`
                        )
                    })}
                </p>
            )}
            {option.action !== 'current' && (
                <Button
                    variant="secondary"
                    size="md"
                    data-billing-option-id={option.id}
                    aria-label={
                        option.action === 'changePeriod'
                            ? t(
                                  'account.subscription.mine.planChange.changePeriodLabel',
                                  undefined,
                                  {
                                      plan: plan.name,
                                      period: t(
                                          `account.subscription.mine.planChange.periodAdverb.${cycle}`
                                      )
                                  }
                              )
                            : t('account.subscription.mine.planChange.chooseLabel', undefined, {
                                  plan: plan.name,
                                  cycle: cycleLabel
                              })
                    }
                    onClick={() => onChoose(option)}
                >
                    {t(
                        option.action === 'changePeriod'
                            ? 'account.subscription.mine.planChange.changePeriod'
                            : 'account.subscription.mine.planChange.choose'
                    )}
                </Button>
            )}
        </article>
    );
}

/** The inclusion list of a card: a bullet per entitlement, a «name: value» line per limit. */
function PlanItems({ items }: { readonly items: PlanChangePlan['visible'] }) {
    return (
        <ul className={styles.items}>
            {items.map((item) => (
                <li key={`${item.kind}-${item.id}`}>
                    {item.kind === 'feature' ? item.label : item.text}
                </li>
            ))}
        </ul>
    );
}
