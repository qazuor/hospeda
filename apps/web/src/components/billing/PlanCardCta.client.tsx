import type { PricingSituationVertical } from '@repo/schemas';
import { useEffect, useId, useMemo, useState } from 'react';
import { CommonPlanCheckout } from '@/components/account/CommonPlanCheckout.client';
import { KeepUnitsSelector } from '@/components/account/KeepUnitsSelector.client';
import { PlanChangePreview } from '@/components/account/PlanChangePreview.client';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { StatusPill } from '@/components/account/ui/StatusPill';
import { PayerEmailPlusWarning } from '@/components/billing/PayerEmailPlusWarning';
import { RememberedPayerEmailNote } from '@/components/billing/RememberedPayerEmailNote';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { hasUnitsAtStake, useKeepUnits } from '@/lib/billing/keep-units';
import { totalCourtesyMonths } from '@/lib/billing/my-subscription-notices';
import {
    type CommonPlanCheckout as CommonPlanCheckoutData,
    findActiveSubscriptionId,
    loadPayerEmailPrefill,
    parsePayerEmail,
    submitPlanChange
} from '@/lib/billing/plan-change-offer';
import {
    loadBillingUnpublishedListing,
    loadPricingSituation,
    loadPricingUnitUsage,
    type PlanCardCtaView,
    resolvePlanCardCta
} from '@/lib/billing/pricing-situation';
import { SIGNUP_CYCLE_LABEL_KEY, SIGNUP_VERTICAL_LABEL_KEY } from '@/lib/billing/signup-checkout';
import { buildUnitFitCopy } from '@/lib/billing/unit-fit';
import type { UnitUsage } from '@/lib/billing/unit-usage';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrlWithParams } from '@/lib/urls';
import styles from './PlanCardCta.module.css';
import { UnitFitLabel } from './UnitFitLabel';

/** Per-card action derived from the API's shared pricing situation. */
export function PlanCardCta({
    locale,
    vertical,
    planId,
    planVersionId,
    billingOptions,
    planName,
    planLimits,
    inheritedPlanVersionId,
    commonPlanVersionIds
}: {
    readonly locale: SupportedLocale;
    readonly vertical: PricingSituationVertical;
    /** The catalog plan id, matched against a permanent grant (HOS-2665). */
    readonly planId?: string;
    readonly planVersionId: string;
    readonly planName?: string;
    /** The catalog limits of the plan, compared with the owner's units (HOS-55). */
    readonly planLimits?: Readonly<Record<string, number>>;
    readonly inheritedPlanVersionId?: string;
    /** The plan versions on sale for common listings, to know what the owner holds (HOS-55). */
    readonly commonPlanVersionIds?: readonly string[];
    readonly billingOptions: { readonly monthly: string; readonly annual: string | null };
}) {
    const [result, setResult] = useState<Awaited<ReturnType<typeof loadPricingSituation>> | null>(
        null
    );
    const { t, tPlural } = useMemo(() => createTranslations(locale), [locale]);
    const [ownsBillingUnpublished, setOwnsBillingUnpublished] = useState(false);
    const [unitUsage, setUnitUsage] = useState<UnitUsage | null>(null);
    const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
    const [changeMessage, setChangeMessage] = useState<string | null>(null);
    const [changePending, setChangePending] = useState(false);
    // HOS-55: what the owner sees before leaving to Mercado Pago from a common plan.
    const [checkout, setCheckout] = useState<CommonPlanCheckoutData | null>(null);
    // HOS-55: which units stay published, and why the server refused a choice.
    const keep = useKeepUnits();
    const [refusal, setRefusal] = useState('');
    const plusWarningId = useId();
    const [payerEmail, setPayerEmail] = useState('');
    const [payerEmailTouched, setPayerEmailTouched] = useState(false);
    const [payerEmailError, setPayerEmailError] = useState(false);
    // HOS-2616: the field fell back to the remembered email, so a note explains it.
    const [usingRememberedEmail, setUsingRememberedEmail] = useState(false);
    const [ownerNotice, setOwnerNotice] = useState<{
        /** The ACTIVE subscription the change applies to; `null` when none can change. */
        readonly subscriptionId: string | null;
        readonly promo: boolean;
        readonly checkoutOpen: boolean;
        readonly paymentMethod: 'CARD' | 'MANUAL';
        readonly courtesyMonths: number;
        readonly liveCourtesyMonths?: number;
    } | null>(null);
    useEffect(() => {
        let active = true;
        void loadPricingSituation({ vertical }).then((situation) => {
            if (!active) return;
            // The primary CTA is never delayed by the extra read (HOS-1977).
            setResult(situation);
            if (
                situation.ok &&
                situation.data.situation === 'SUBSCRIBED' &&
                ['ACTIVE', 'GRACE_PERIOD', 'PAUSED', 'SUSPENDED'].includes(situation.data.status)
            ) {
                void billingSubscriptionApi
                    .listMine({})
                    .then((mine) => {
                        if (!active || !mine.ok) return;
                        const rows = mine.data.subscriptions.filter(
                            (item) => item.vertical === vertical
                        );
                        // An unfinished signup can sit first: the change applies to the ACTIVE one.
                        const row = rows.find((item) => item.status === 'ACTIVE') ?? rows[0];
                        setOwnerNotice(
                            row
                                ? {
                                      subscriptionId: row.status === 'ACTIVE' ? row.id : null,
                                      promo: row.promo != null,
                                      checkoutOpen: row.succession?.checkoutOpen === true,
                                      paymentMethod: row.paymentMethod,
                                      liveCourtesyMonths: row.liveCourtesyMonths,
                                      courtesyMonths: totalCourtesyMonths({
                                          row,
                                          deferredCourtesies: mine.data.deferredCourtesies ?? []
                                      })
                                  }
                                : null
                        );
                    })
                    .catch(() => setOwnerNotice(null));
            }
            void loadPricingUnitUsage({ vertical, situation }).then((usage) => {
                if (active) setUnitUsage(usage);
            });
            // Only worth reading for an unspent trial.
            if (situation.ok && situation.data.situation === 'FIRST_USE') {
                void loadBillingUnpublishedListing({ vertical }).then((owns) => {
                    if (active) setOwnsBillingUnpublished(owns);
                });
            }
        });
        return () => {
            active = false;
        };
    }, [vertical]);
    const view: PlanCardCtaView = result
        ? resolvePlanCardCta({
              locale,
              vertical,
              plan: { planId, planVersionId, billingOptions },
              result,
              ownsBillingUnpublishedListing: ownsBillingUnpublished
          })
        : { kind: 'none' };
    const label = t(SIGNUP_VERTICAL_LABEL_KEY[vertical]);
    /** Prefill the payer email with the one declared on the current subscription (HOS-2218). */
    async function prefillPayerEmail() {
        if (payerEmailTouched || payerEmail) return;
        const subscriptionId = await findActiveSubscriptionId({ vertical });
        if (!subscriptionId) return;
        const prefill = await loadPayerEmailPrefill({ subscriptionId });
        if (!prefill.email) return;
        setPayerEmail((current) => current || prefill.email);
        setUsingRememberedEmail((current) => current || prefill.remembered);
    }
    async function confirmPlanChange() {
        if (!selectedOptionId) return;
        const email = parsePayerEmail({ value: payerEmail });
        if (!email) {
            setPayerEmailError(true);
            return;
        }
        setPayerEmailError(false);
        setRefusal('');
        setChangePending(true);
        try {
            const subscriptionId = await findActiveSubscriptionId({ vertical });
            if (!subscriptionId) {
                setChangeMessage(t('account.subscription.mine.planChange.error'));
                return;
            }
            const outcome = await submitPlanChange({
                subscriptionId,
                billingOptionId: selectedOptionId,
                payerEmail: email,
                keepSelection: keep.selection,
                locale
            });
            if (outcome.kind === 'redirect') {
                window.location.assign(outcome.checkoutUrl);
                return;
            }
            if (outcome.kind === 'commonPlanCheckout') {
                setCheckout(outcome.checkout);
                return;
            }
            if (outcome.invalidSelection) {
                setRefusal(outcome.message);
                keep.reload();
                return;
            }
            setChangeMessage(outcome.message);
        } catch {
            setChangeMessage(t('account.subscription.mine.planChange.error'));
        } finally {
            setChangePending(false);
        }
    }
    const changeOptionIds =
        view.kind === 'planChange'
            ? view.optionIds
            : view.kind === 'current'
              ? view.changeOptions
              : [];
    const blockedStatus =
        result?.ok && result.data.situation === 'SUBSCRIBED' ? result.data.status : null;
    const unitFit =
        planLimits && ['checkout', 'planChange', 'current'].includes(view.kind)
            ? buildUnitFitCopy({ usage: unitUsage, limits: planLimits, locale })
            : null;
    // With units, confirming waits for the list of which ones stay.
    const currentFamily =
        result?.ok &&
        result.data.situation === 'SUBSCRIBED' &&
        result.data.planVersionId &&
        commonPlanVersionIds?.includes(result.data.planVersionId)
            ? 'SINGLE'
            : undefined;
    const isTargetForUnits = commonPlanVersionIds?.includes(planVersionId) === false;
    const unitsAtStake = hasUnitsAtStake({
        isAccommodation: vertical === 'accommodation',
        usage: unitUsage,
        currentFamily,
        isTargetForUnits
    });
    const isCurrentTouristPlan = vertical === 'tourist' && view.kind === 'current';
    return (
        <div
            data-testid="pricing-card-cta"
            data-kind={view.kind}
            data-plan-version-id={planVersionId}
            data-loaded={result !== null}
            data-has-both-cycles={billingOptions.annual !== null}
            className={styles.root}
        >
            <UnitFitLabel
                copy={unitFit}
                showDetails={view.kind === 'checkout'}
            />
            {view.kind === 'checkout' &&
                view.links.map(({ cycle, href, resumes }) => (
                    <LinkButton
                        key={cycle}
                        href={href}
                        data-cycle={cycle}
                        variant="accent"
                        fullWidth
                    >
                        {t(
                            resumes
                                ? 'publish.subscribe.continuePayment'
                                : cycle === 'monthly'
                                  ? 'publish.subscribe.checkoutMonthly'
                                  : 'publish.subscribe.checkoutAnnual'
                        )}
                        {vertical === 'tourist' &&
                            result?.ok &&
                            result.data.situation === 'CHECKOUT' &&
                            planName && (
                                <>
                                    {' '}
                                    ·{' '}
                                    {t('pricing.planStatus.upgrade', undefined, { plan: planName })}
                                </>
                            )}
                    </LinkButton>
                ))}
            {view.kind === 'republish' && (
                <>
                    <p>{t('publish.subscribe.republishFromPropertiesHint')}</p>
                    <a
                        href={view.href}
                        className={styles.primary}
                    >
                        {t('publish.subscribe.republishFromProperties')}
                    </a>
                </>
            )}
            {view.kind === 'current' && (
                <StatusPill
                    tone="success"
                    className={styles.currentPlan}
                >
                    {vertical === 'tourist'
                        ? t('pricing.planStatus.current')
                        : t('publish.subscribe.currentPlan', undefined, { vertical: label })}
                </StatusPill>
            )}
            {isCurrentTouristPlan && (
                <LinkButton
                    href={buildUrlWithParams({
                        locale,
                        path: 'mi-cuenta/suscripcion',
                        params: { domain: 'tourist' }
                    })}
                    variant="accent"
                    fullWidth
                >
                    {t('pricing.planStatus.manage')}
                </LinkButton>
            )}
            {view.kind === 'granted' && (
                <>
                    <StatusPill
                        tone="success"
                        className={styles.currentPlan}
                    >
                        {vertical === 'tourist'
                            ? t('pricing.planStatus.current')
                            : t('publish.subscribe.currentPlan', undefined, { vertical: label })}
                    </StatusPill>
                    <p data-testid="pricing-plan-granted">{t('pricing.planStatus.granted')}</p>
                </>
            )}
            {view.kind === 'vipInherited' && planVersionId === inheritedPlanVersionId && (
                <p>{t('publish.subscribe.touristVipInherited')}</p>
            )}
            {blockedStatus === 'PAUSED' && (
                <p data-testid="pricing-plan-change-paused">
                    {t('account.subscription.mine.planChange.reason.paused')}
                </p>
            )}
            {blockedStatus === 'GRACE_PERIOD' && ownerNotice?.paymentMethod && (
                <p data-testid="pricing-plan-change-grace">
                    {t(`account.subscription.mine.graceChangePlan.${ownerNotice.paymentMethod}`)}
                </p>
            )}
            {ownerNotice?.checkoutOpen && (
                <p data-testid="pricing-plan-change-checkout">
                    {t(
                        blockedStatus === 'SUSPENDED'
                            ? 'account.subscription.mine.planChange.reason.successionCoverage'
                            : 'account.subscription.mine.planChange.reason.succession'
                    )}
                </p>
            )}
            {ownerNotice &&
                !ownerNotice.checkoutOpen &&
                !checkout &&
                changeOptionIds.map((id) => (
                    <button
                        key={id}
                        type="button"
                        className={styles.secondary}
                        data-billing-option-id={id}
                        data-cycle={id === billingOptions.monthly ? 'monthly' : 'annual'}
                        onClick={() => {
                            if (id !== selectedOptionId) keep.reset();
                            setRefusal('');
                            setSelectedOptionId(id);
                            void prefillPayerEmail();
                        }}
                    >
                        {view.kind === 'current' ? (
                            t(
                                id === billingOptions.monthly
                                    ? 'publish.subscribe.switchToMonthly'
                                    : 'publish.subscribe.switchToAnnual'
                            )
                        ) : (
                            <>
                                {t('account.subscription.mine.planChange.pricingOpen')} ·{' '}
                                {t(
                                    SIGNUP_CYCLE_LABEL_KEY[
                                        id === billingOptions.monthly ? 'monthly' : 'annual'
                                    ]
                                )}
                            </>
                        )}
                    </button>
                ))}
            {checkout && (
                <CommonPlanCheckout
                    checkout={checkout}
                    locale={locale}
                />
            )}
            {selectedOptionId && !changeMessage && !checkout && (
                <div data-testid="pricing-plan-change-confirm">
                    <PlanChangePreview
                        subscriptionId={ownerNotice?.subscriptionId ?? null}
                        billingOptionId={selectedOptionId}
                        planName={planName ?? label}
                        cycleLabel={t(
                            SIGNUP_CYCLE_LABEL_KEY[
                                selectedOptionId === billingOptions.monthly ? 'monthly' : 'annual'
                            ]
                        )}
                        locale={locale}
                        keep={keep}
                        isFromCommonPlan={currentFamily === 'SINGLE' && isTargetForUnits}
                        keptCourtesyMonths={
                            selectedOptionId === billingOptions.monthly
                                ? ownerNotice?.liveCourtesyMonths
                                : 0
                        }
                    />
                    {refusal && <p role="alert">{refusal}</p>}
                    <KeepUnitsSelector
                        keep={keep}
                        locale={locale}
                        isRequired={unitsAtStake}
                        disabled={changePending}
                    />
                    {view.kind === 'planChange' &&
                        unitFit?.details.map((detail) => (
                            <p
                                key={detail}
                                data-testid="pricing-plan-change-units"
                            >
                                {detail}
                            </p>
                        ))}
                    {usingRememberedEmail ? (
                        <RememberedPayerEmailNote
                            locale={locale}
                            email={payerEmail}
                            onChange={() => setUsingRememberedEmail(false)}
                        />
                    ) : (
                        <label className={styles.field}>
                            <span>{t('account.subscription.mine.planChange.payerEmailLabel')}</span>
                            <input
                                type="email"
                                name="payerEmail"
                                autoComplete="email"
                                required
                                value={payerEmail}
                                aria-invalid={payerEmailError}
                                aria-describedby={plusWarningId}
                                data-testid="pricing-plan-change-payer-email"
                                onChange={(event) => {
                                    setPayerEmailTouched(true);
                                    setPayerEmail(event.target.value);
                                }}
                            />
                            <small>
                                {t('account.subscription.mine.planChange.payerEmailHint')}
                            </small>
                        </label>
                    )}
                    {!usingRememberedEmail && (
                        <PayerEmailPlusWarning
                            id={plusWarningId}
                            locale={locale}
                            value={payerEmail}
                            testId="pricing-plan-change-payer-email-plus-warning"
                        />
                    )}
                    {payerEmailError && (
                        <p
                            role="alert"
                            data-testid="pricing-plan-change-payer-email-error"
                        >
                            {t('account.subscription.mine.planChange.payerEmailInvalid')}
                        </p>
                    )}
                    {ownerNotice?.promo && (
                        <p data-testid="pricing-plan-change-promo-warning">
                            {t('account.subscription.mine.planChange.promoLost')}
                        </p>
                    )}
                    {selectedOptionId !== billingOptions.monthly &&
                        ownerNotice &&
                        ownerNotice.courtesyMonths > 0 && (
                            <p data-testid="pricing-plan-change-courtesy-warning">
                                {tPlural(
                                    'account.subscription.mine.planChange.courtesyLost',
                                    ownerNotice.courtesyMonths,
                                    { count: ownerNotice.courtesyMonths }
                                )}
                            </p>
                        )}
                    <button
                        type="button"
                        className={styles.primary}
                        disabled={changePending || (unitsAtStake && !keep.isRead)}
                        onClick={() => void confirmPlanChange()}
                    >
                        {t('account.subscription.mine.planChange.confirm')}
                    </button>
                </div>
            )}
            {changeMessage && <p role="status">{changeMessage}</p>}
        </div>
    );
}
