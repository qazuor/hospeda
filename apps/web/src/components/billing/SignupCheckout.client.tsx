import { SignupNoticeResponseSchema } from '@repo/schemas';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { PageHeader } from '@/components/account/ui/PageHeader';
import type { StartSubscriptionResponse } from '@/lib/api/endpoints-protected';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import {
    formatSignupWindowEnd,
    payerEmailHasPlus,
    resolveDeclaredPayerEmail,
    resolveSignupPendingAttempt,
    resolveSignupRejection,
    SIGNUP_VERTICAL_LABEL_KEY,
    type SignupPendingAttempt,
    type SignupPlanSummary,
    type SignupTouristVipNotice,
    type SignupTrialNotice
} from '@/lib/billing/signup-checkout';
import { normalizeSignupPromoCode, readSignupPromoRejection } from '@/lib/billing/signup-promo';
import { useRememberedPayerEmail } from '@/lib/billing/use-remembered-payer-email';
import { useSignupPromoPreview } from '@/lib/billing/use-signup-promo-preview';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { resolveSafeExternalUrl } from '@/lib/safe-external-url';
import { PaidSignupsPausedNotice } from './PaidSignupsPausedNotice';
import { PayerEmailInput } from './PayerEmailInput';
import { PendingAttemptPanel } from './PendingAttemptPanel';
import { RefereeDiscountNotice } from './RefereeDiscountNotice.client';
import { RememberedPayerEmailNote } from './RememberedPayerEmailNote';
import styles from './SignupCheckout.module.css';
import { SignupCheckoutSummary } from './SignupCheckoutSummary';
import { SignupPromoCodeInput } from './SignupPromoCodeInput';
import { TouristVipNoticeBlock } from './TouristVipNoticeBlock';
import { UnconfirmedChargeNotice } from './UnconfirmedChargeNotice';

/** Props for the minimum protected signup checkout island. */
export interface SignupCheckoutProps {
    readonly locale: SupportedLocale;
    readonly billingOptionId: string;
    readonly accountEmail: string;
    readonly plansHref: string;
    readonly vertical?: keyof typeof SIGNUP_VERTICAL_LABEL_KEY | null;
    readonly trialNotice: SignupTrialNotice | null;
    readonly touristVipNotice: SignupTouristVipNotice | null;
    readonly planSummary: SignupPlanSummary | null;
    readonly pendingAttempt: SignupPendingAttempt | null;
    readonly manualPaymentOnly: boolean;
    /** Something the user cancelled in this vertical may still charge; it warns, never blocks. */
    readonly unconfirmedCharge?: boolean;
}

type CheckoutView =
    | { readonly state: 'idle' | 'submitting' }
    | { readonly state: 'pending'; readonly data: StartSubscriptionResponse }
    | { readonly state: 'rejected'; readonly rejection: ReturnType<typeof resolveSignupRejection> }
    | { readonly state: 'paused' };

/** Render and start a signup only after an explicit confirmation click. */
export function SignupCheckout({
    locale,
    billingOptionId,
    accountEmail,
    plansHref,
    vertical = null,
    trialNotice,
    touristVipNotice,
    planSummary,
    pendingAttempt,
    manualPaymentOnly,
    unconfirmedCharge = false
}: SignupCheckoutProps) {
    // Announces hydration with `data-hydrated` (same ref-based pattern as
    // ListingEditor, HOS-1080): the payer-email input is server-rendered, so a
    // fill before React attaches is silently reset to `accountEmail` (HOS-1890).
    const checkoutRef = useRef<HTMLElement>(null);
    useEffect(() => {
        checkoutRef.current?.setAttribute('data-hydrated', 'true');
    }, []);
    const [view, setView] = useState<CheckoutView>(() =>
        manualPaymentOnly
            ? {
                  state: 'rejected',
                  rejection: resolveSignupRejection({
                      error: { status: 422, reason: 'PLAN_NOT_SELF_SERVICE' }
                  })
              }
            : { state: 'idle' }
    );
    const [activePendingAttempt, setActivePendingAttempt] = useState(
        manualPaymentOnly ? null : pendingAttempt
    );
    const [successorDeadline, setSuccessorDeadline] = useState<string | null | undefined>();
    const [pendingAttemptCancelled, setPendingAttemptCancelled] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const [payerEmail, setPayerEmail] = useState(accountEmail);
    const [payerEmailError, setPayerEmailError] = useState(false);
    // HOS-2616: the email declared on the last approved charge prefills the checkout until the
    // payer types another one or asks to change it. It is declared, never confirmed.
    const { rememberedEmail } = useRememberedPayerEmail();
    const [usingRememberedEmail, setUsingRememberedEmail] = useState(false);
    const payerEmailEdited = useRef(false);
    const payerEmailInputRef = useRef<HTMLInputElement>(null);
    const focusPayerEmail = useRef(false);
    useEffect(() => {
        // The note's button disappears when the field opens: keep keyboard focus on the field.
        if (!usingRememberedEmail && focusPayerEmail.current) {
            focusPayerEmail.current = false;
            payerEmailInputRef.current?.focus();
        }
    }, [usingRememberedEmail]);
    useEffect(() => {
        if (!rememberedEmail || payerEmailEdited.current) return;
        setPayerEmail(rememberedEmail);
        setUsingRememberedEmail(true);
    }, [rememberedEmail]);
    // HOS-2728: the email Mercado Pago refused. The form comes back with the field open, focused
    // and this note, so the person corrects it in place; the next start recreates the same row.
    const [refusedPayerEmail, setRefusedPayerEmail] = useState<string | null>(null);
    const [refusedCause, setRefusedCause] = useState<
        'PAYER_EMAIL_NOT_ACCEPTED' | 'PAYER_SITE_MISMATCH'
    >('PAYER_EMAIL_NOT_ACCEPTED');
    useEffect(() => {
        if (refusedPayerEmail !== null) payerEmailInputRef.current?.focus();
    }, [refusedPayerEmail]);
    // HOS-3104: the optional code typed at checkout, and why the API refused it.
    const [promoCode, setPromoCode] = useState('');
    const [promoErrorKey, setPromoErrorKey] = useState<string | null>(null);
    // HOS-3143: "Apply" previews the typed code, so the summary shows the first charge with it.
    const promoPreview = useSignupPromoPreview({ billingOptionId, planSummary });
    const applyPromo = async () => {
        const { errorKey, stale } = await promoPreview.apply({ code: promoCode });
        if (!stale) setPromoErrorKey(errorKey);
    };
    const { t, tPlural } = useMemo(() => createTranslations(locale), [locale]);

    const start = async () => {
        if (view.state === 'submitting' || view.state === 'pending') return;
        const resolvedEmail = resolveDeclaredPayerEmail({ value: payerEmail });
        if (!resolvedEmail.ok) {
            setPayerEmailError(true);
            return;
        }
        setView({ state: 'submitting' });
        setPromoErrorKey(null);
        try {
            const result = await billingSubscriptionApi.start({
                billingOptionId,
                payerEmail: resolvedEmail.email,
                promoCode: normalizeSignupPromoCode({ value: promoCode })
            });
            if (!result.ok) {
                const promoRejection = readSignupPromoRejection({ error: result.error });
                if (promoRejection) {
                    // The typed code was refused: keep the form open so it can be fixed or cleared.
                    setPromoErrorKey(promoRejection.messageKey);
                    setView({ state: 'idle' });
                    return;
                }
                // HOS-1749: new paid signups are paused by an admin; retrying cannot help.
                if (
                    result.error.status === 409 &&
                    result.error.code === 'NEW_PAID_SIGNUPS_FROZEN'
                ) {
                    setView({ state: 'paused' });
                    return;
                }
                if (result.error.status === 409 && result.error.reason === 'COMMITMENT_TAKEN') {
                    try {
                        const notice = await billingSubscriptionApi.signupNotice({
                            billingOptionId
                        });
                        const parsed = notice.ok
                            ? SignupNoticeResponseSchema.safeParse(notice.data)
                            : null;
                        if (
                            parsed?.success &&
                            parsed.data.blockingCommitment?.takenBy === 'SUCCESSOR_PENDING'
                        ) {
                            setSuccessorDeadline(parsed.data.blockingCommitment.checkoutDeadline);
                            setView({
                                state: 'rejected',
                                rejection: resolveSignupRejection({ error: result.error })
                            });
                            return;
                        }
                        const found = resolveSignupPendingAttempt({ result: notice });
                        if (found) {
                            setActivePendingAttempt(found);
                            setView({ state: 'idle' });
                            return;
                        }
                    } catch {
                        // Preserve the existing rejection when the refresh cannot be read.
                    }
                }
                const rejection = resolveSignupRejection({ error: result.error });
                if (
                    rejection.cause === 'PAYER_EMAIL_NOT_ACCEPTED' ||
                    rejection.cause === 'PAYER_SITE_MISMATCH'
                ) {
                    payerEmailEdited.current = true;
                    setUsingRememberedEmail(false);
                    setRefusedCause(rejection.cause);
                    setRefusedPayerEmail(resolvedEmail.email);
                    setView({ state: 'idle' });
                    return;
                }
                setView({ state: 'rejected', rejection });
                return;
            }
            const checkoutUrl = resolveSafeExternalUrl(result.data.checkoutUrl);
            if (checkoutUrl) {
                // The spec sends a freshly created signup to the provider's
                // init_point (HOS-1352 decision log, line 1115), same as the
                // alta. Retaking an existing attempt is PendingAttemptPanel's
                // job, never this post-start screen (HOS-1896). The view stays
                // in `submitting`, so the confirm button cannot start a second
                // signup while the browser leaves the page.
                window.location.href = checkoutUrl;
                return;
            }
            setView({ state: 'pending', data: result.data });
        } catch {
            setView({ state: 'rejected', rejection: resolveSignupRejection({}) });
        }
    };

    const cancelPendingAttempt = async () => {
        if (!activePendingAttempt || cancelling) return;
        setCancelling(true);
        try {
            const result = await billingSubscriptionApi.cancelPendingAttempt({
                subscriptionId: activePendingAttempt.subscriptionId
            });
            if (result.ok) {
                setActivePendingAttempt(null);
                setPendingAttemptCancelled(true);
                setView({ state: 'idle' });
                return;
            }
            setView({
                state: 'rejected',
                rejection: resolveSignupRejection({ error: result.error })
            });
        } catch {
            setView({ state: 'rejected', rejection: resolveSignupRejection({}) });
        } finally {
            setCancelling(false);
        }
    };

    const pending = view.state === 'pending' ? view.data : null;
    const safeCheckoutUrl = pending ? resolveSafeExternalUrl(pending.checkoutUrl) : undefined;
    const rejected = view.state === 'rejected' ? view.rejection : null;
    const busy = view.state === 'submitting';

    return (
        <section
            ref={checkoutRef}
            className={styles.container}
            data-testid="signup-checkout"
            data-state={view.state}
            data-tourist-vip={touristVipNotice?.kind ?? 'NOT_AFFECTED'}
        >
            {view.state !== 'pending' && !activePendingAttempt && (
                <PageHeader
                    className={styles.pageHeader}
                    locale={locale}
                    title={t('billing.checkout.signup.title')}
                    description={t('billing.checkout.signup.intro')}
                />
            )}
            {/* Also over a pending attempt: resuming it goes straight to Mercado Pago. */}
            {unconfirmedCharge && (view.state === 'idle' || view.state === 'submitting') && (
                <UnconfirmedChargeNotice locale={locale} />
            )}
            {activePendingAttempt && view.state === 'idle' && (
                <PendingAttemptPanel
                    attempt={activePendingAttempt}
                    locale={locale}
                    vertical={vertical}
                    busy={cancelling}
                    onCancel={() => void cancelPendingAttempt()}
                />
            )}
            {pendingAttemptCancelled && (
                <p data-testid="signup-checkout-pending-attempt-cancelled">
                    {t('billing.checkout.signup.pendingAttempt.cancelled')}
                </p>
            )}
            {(view.state === 'idle' || view.state === 'submitting') && !activePendingAttempt ? (
                <>
                    {promoPreview.summary && (
                        <SignupCheckoutSummary
                            plan={promoPreview.summary}
                            locale={locale}
                            vertical={vertical}
                        />
                    )}
                    <RefereeDiscountNotice
                        locale={locale}
                        cycle={planSummary?.cycle ?? null}
                    />
                    {usingRememberedEmail ? (
                        <div className={styles.payerEmailField}>
                            <RememberedPayerEmailNote
                                locale={locale}
                                email={payerEmail}
                                onChange={() => {
                                    payerEmailEdited.current = true;
                                    focusPayerEmail.current = true;
                                    setUsingRememberedEmail(false);
                                }}
                            />
                        </div>
                    ) : (
                        <PayerEmailInput
                            locale={locale}
                            inputRef={payerEmailInputRef}
                            value={payerEmail}
                            invalid={payerEmailError}
                            refused={refusedPayerEmail === null ? null : refusedCause}
                            refusedHasPlus={payerEmailHasPlus({ value: refusedPayerEmail ?? '' })}
                            onChange={(value) => {
                                payerEmailEdited.current = true;
                                setPayerEmail(value);
                                setPayerEmailError(false);
                            }}
                            onBlur={(value) =>
                                setPayerEmailError(!resolveDeclaredPayerEmail({ value }).ok)
                            }
                        />
                    )}
                    <SignupPromoCodeInput
                        locale={locale}
                        value={promoCode}
                        errorKey={promoErrorKey}
                        disabled={busy}
                        applied={promoPreview.appliedCode !== null}
                        applying={promoPreview.applying}
                        onApply={() => void applyPromo()}
                        onChange={(value) => {
                            setPromoCode(value);
                            setPromoErrorKey(null);
                            promoPreview.clear();
                        }}
                    />
                    {trialNotice && (
                        <div
                            className={styles.trialNotice}
                            data-testid="signup-checkout-trial-notice"
                            data-kind={trialNotice.kind}
                            role="note"
                        >
                            {trialNotice.kind === 'RUNNING' ? (
                                <>
                                    <p>
                                        {tPlural(
                                            'billing.checkout.signup.trialNotice.running',
                                            trialNotice.daysLeft,
                                            {
                                                days: trialNotice.daysLeft,
                                                date: formatSignupWindowEnd({
                                                    iso: trialNotice.endsAt,
                                                    locale
                                                })
                                            }
                                        )}
                                    </p>
                                    <p>{t('billing.checkout.signup.trialNotice.endsOnCharge')}</p>
                                    <p>{t('billing.checkout.signup.trialNotice.keepsOnDecline')}</p>
                                </>
                            ) : (
                                <p>{t('billing.checkout.signup.trialNotice.unknown')}</p>
                            )}
                        </div>
                    )}
                    {touristVipNotice && (
                        <TouristVipNoticeBlock
                            notice={touristVipNotice}
                            locale={locale}
                        />
                    )}
                    <div className={styles.actions}>
                        <LinkButton
                            variant="secondary"
                            href={plansHref}
                            data-testid="signup-checkout-back"
                        >
                            {t('billing.checkout.signup.back')}
                        </LinkButton>
                        <button
                            className={styles.primary}
                            type="button"
                            data-testid="signup-checkout-confirm"
                            disabled={busy}
                            onClick={() => void start()}
                        >
                            {busy
                                ? t('billing.checkout.signup.submitting')
                                : t('billing.checkout.signup.confirm')}
                        </button>
                    </div>
                </>
            ) : null}
            {pending && (
                <div
                    className={styles.message}
                    data-testid="signup-checkout-pending"
                    data-subscription-id={pending.subscriptionId}
                    data-vertical={pending.vertical}
                >
                    <h2>
                        {t('billing.checkout.signup.pending.title', undefined, {
                            vertical: t(
                                SIGNUP_VERTICAL_LABEL_KEY[pending.vertical] ??
                                    'billing.checkout.signup.vertical.unknown'
                            )
                        })}
                    </h2>
                    {safeCheckoutUrl && (
                        <a
                            data-testid="signup-checkout-resume-link"
                            href={resolveSafeExternalUrl(pending.checkoutUrl)}
                            rel="noopener noreferrer"
                        >
                            {t('billing.checkout.signup.pending.resume')}
                        </a>
                    )}
                    <p>
                        {t('billing.checkout.signup.pending.windowEnds', undefined, {
                            date: formatSignupWindowEnd({
                                iso: pending.authorizationWindowEndsAt,
                                locale
                            })
                        })}
                    </p>
                    <time
                        data-testid="signup-checkout-window-ends"
                        dateTime={pending.authorizationWindowEndsAt}
                    >
                        {formatSignupWindowEnd({ iso: pending.authorizationWindowEndsAt, locale })}
                    </time>
                </div>
            )}
            {rejected && (
                <div
                    className={styles.message}
                    data-testid="signup-checkout-rejection"
                    data-reason={rejected.reason}
                    role="alert"
                >
                    <p>
                        {successorDeadline !== undefined && rejected.reason === 'COMMITMENT_TAKEN'
                            ? successorDeadline
                                ? t(
                                      'account.subscription.signupTakenBy.successorDeadline',
                                      undefined,
                                      {
                                          date: formatSignupWindowEnd({
                                              iso: successorDeadline,
                                              locale
                                          })
                                      }
                                  )
                                : t('account.subscription.signupTakenBy.successor')
                            : t(rejected.messageKey)}
                    </p>
                    {rejected.showPlansLink && (
                        <a
                            data-testid="signup-checkout-plans-link"
                            href={plansHref}
                        >
                            {t('billing.checkout.signup.rejection.seePlans')}
                        </a>
                    )}
                    {rejected.retryable && (
                        <button
                            type="button"
                            data-testid="signup-checkout-retry"
                            onClick={() => setView({ state: 'idle' })}
                        >
                            {t('billing.checkout.signup.retry')}
                        </button>
                    )}
                </div>
            )}
            {view.state === 'paused' && (
                <PaidSignupsPausedNotice
                    locale={locale}
                    variant="signup"
                    testId="signup-checkout-paused-notice"
                />
            )}
        </section>
    );
}
