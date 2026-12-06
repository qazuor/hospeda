import { SignupNoticeResponseSchema } from '@repo/schemas';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { PageHeader } from '@/components/account/ui/PageHeader';
import type { StartSubscriptionResponse } from '@/lib/api/endpoints-protected';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import {
    formatSignupWindowEnd,
    resolveDeclaredPayerEmail,
    resolveSignupPendingAttempt,
    resolveSignupRejection,
    SIGNUP_VERTICAL_LABEL_KEY,
    type SignupPendingAttempt,
    type SignupPlanSummary,
    type SignupTouristVipNotice,
    type SignupTrialNotice
} from '@/lib/billing/signup-checkout';
import { useRememberedPayerEmail } from '@/lib/billing/use-remembered-payer-email';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { resolveSafeExternalUrl } from '@/lib/safe-external-url';
import { PaidSignupsPausedNotice } from './PaidSignupsPausedNotice';
import { PendingAttemptPanel } from './PendingAttemptPanel';
import { RememberedPayerEmailNote } from './RememberedPayerEmailNote';
import styles from './SignupCheckout.module.css';
import { SignupCheckoutSummary } from './SignupCheckoutSummary';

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
}

const TOURIST_VIP_NOTICE_KEY: Record<SignupTouristVipNotice['kind'], string> = {
    CANCELLED_ON_RETURN: 'billing.checkout.signup.touristVipNotice.cancelledOnReturn',
    CANCELLED_ON_ACTIVATION: 'billing.checkout.signup.touristVipNotice.cancelledOnActivation',
    UNKNOWN: 'billing.checkout.signup.touristVipNotice.unknown'
};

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
    manualPaymentOnly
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
    const payerEmailInputId = useId();
    const payerEmailHelpId = useId();
    const payerEmailErrorId = useId();
    const { t, tPlural } = useMemo(() => createTranslations(locale), [locale]);

    const start = async () => {
        if (view.state === 'submitting' || view.state === 'pending') return;
        const resolvedEmail = resolveDeclaredPayerEmail({ value: payerEmail });
        if (!resolvedEmail.ok) {
            setPayerEmailError(true);
            return;
        }
        setView({ state: 'submitting' });
        try {
            const result = await billingSubscriptionApi.start({
                billingOptionId,
                payerEmail: resolvedEmail.email
            });
            if (!result.ok) {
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
                setView({
                    state: 'rejected',
                    rejection: resolveSignupRejection({ error: result.error })
                });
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
                    {planSummary && (
                        <SignupCheckoutSummary
                            plan={planSummary}
                            locale={locale}
                            vertical={vertical}
                        />
                    )}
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
                        <div className={styles.payerEmailField}>
                            <label
                                className={styles.payerEmailLabel}
                                htmlFor={payerEmailInputId}
                            >
                                {t('billing.checkout.signup.payerEmail.label')}
                            </label>
                            <p
                                className={styles.payerEmailHint}
                                id={payerEmailHelpId}
                            >
                                {t('billing.checkout.signup.payerEmail.hint')}
                            </p>
                            <input
                                id={payerEmailInputId}
                                ref={payerEmailInputRef}
                                className={styles.payerEmailInput}
                                type="email"
                                inputMode="email"
                                autoComplete="email"
                                data-testid="signup-checkout-payer-email"
                                value={payerEmail}
                                aria-invalid={payerEmailError}
                                aria-describedby={`${payerEmailHelpId}${payerEmailError ? ` ${payerEmailErrorId}` : ''}`}
                                onChange={(event) => {
                                    payerEmailEdited.current = true;
                                    setPayerEmail(event.currentTarget.value);
                                    setPayerEmailError(false);
                                }}
                                onBlur={(event) => {
                                    setPayerEmailError(
                                        !resolveDeclaredPayerEmail({
                                            value: event.currentTarget.value
                                        }).ok
                                    );
                                }}
                            />
                            {payerEmailError && (
                                <p
                                    className={styles.payerEmailError}
                                    id={payerEmailErrorId}
                                    role="alert"
                                >
                                    {t('billing.checkout.signup.payerEmail.invalid')}
                                </p>
                            )}
                        </div>
                    )}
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
                        <div
                            className={styles.trialNotice}
                            data-testid="signup-checkout-tourist-vip-notice"
                            role="note"
                        >
                            {touristVipNotice.kind === 'CANCELLED_ON_ACTIVATION' ? (
                                <p>
                                    {touristVipNotice.paidUntil
                                        ? t(
                                              'billing.checkout.signup.touristVipNotice.cancelledOnActivationUntil',
                                              undefined,
                                              {
                                                  date: formatSignupWindowEnd({
                                                      iso: touristVipNotice.paidUntil,
                                                      locale
                                                  }).replace(/\.$/, '')
                                              }
                                          )
                                        : t(TOURIST_VIP_NOTICE_KEY[touristVipNotice.kind])}
                                </p>
                            ) : touristVipNotice.kind === 'UNKNOWN' ? (
                                <>
                                    <p>{t(TOURIST_VIP_NOTICE_KEY[touristVipNotice.kind])}</p>
                                    <p>
                                        {t(
                                            'billing.checkout.signup.touristVipNotice.unknownOnActivation'
                                        )}
                                    </p>
                                </>
                            ) : (
                                <p>{t(TOURIST_VIP_NOTICE_KEY[touristVipNotice.kind])}</p>
                            )}
                        </div>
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
