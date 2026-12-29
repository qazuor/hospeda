import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ReferralInviteCard } from '@/components/account/referrals/ReferralInviteCard.client';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { resolveEmailRefusalMessageKey } from '@/lib/billing/signup-checkout';
import {
    RETURN_POLL_TIMEOUT_MS,
    type ReturnView,
    resolveRetryPayerEmail,
    resolveReturnView,
    retryCheckout,
    retryNeedsEmailField,
    returnPollDelayMs,
    withReturnRefreshedParam
} from '@/lib/billing/subscription-return';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { PayerEmailPlusWarning } from './PayerEmailPlusWarning';
import { PurchaseStatusPanel } from './PurchaseStatusPanel';
import styles from './SubscriptionReturn.module.css';

/** Props of the Mercado Pago return screen (HOS-1979). */
export interface SubscriptionReturnProps {
    readonly locale: SupportedLocale;
    readonly subscriptionId: string;
    /** Status read server-side on the first render; `null` when that read failed. */
    readonly initialStatus: string | null;
    /** Billing option of the attempt, used by the one-click retry. */
    readonly billingOptionId: string | null;
    /** Account email; only prefills the email field when the attempt stored none. */
    readonly accountEmail: string;
    /** Email the payer declared on the rejected attempt (HOS-1890), when stored. */
    readonly declaredPayerEmail: string | null;
    /** Localized plan name for a declined signup notice. */
    readonly attemptPlanName?: string;
    /**
     * The ONE island that owns the visibility of `[data-subscription-sections]` (HOS-2767): the
     * returning attempt's. Declined-signup notices render this island too and must never
     * un-hide the sections while that attempt is being checked.
     */
    readonly controlsSections?: boolean;
    /** The server-rendered card already shows this subscription confirmed: no refresh needed. */
    readonly cardConfirmed?: boolean;
    /** This load is already the one refresh a confirmation makes (`refreshed=1` on the URL). */
    readonly alreadyRefreshed?: boolean;
    /** Page refresh callback; defaults to reloading this URL marked `refreshed=1`. */
    readonly refreshPage?: () => void;
}

/** Wall-clock milliseconds; the polling deadline is measured with it (HOS-2767). */
const nowMs = (): number => Date.now();

/**
 * Result screen shown after the payer returns from Mercado Pago.
 *
 * Reads the real status; while the webhook has not arrived it re-reads on a backing-off
 * schedule (`returnPollDelayMs`) until a wall-clock deadline (`RETURN_POLL_TIMEOUT_MS`).
 * Polling pauses while the tab is hidden, and a read still in flight when the island stops is
 * ignored. For the whole check the owning island keeps the subscription sections hidden, so
 * the card's «Terminar el pago» and «Cancelar este intento» cannot be pressed by someone who
 * already paid (HOS-2767); past the deadline they come back with a warning not to cancel.
 *
 * On confirmation the page reloads ONCE to re-render the card from the protected read, unless
 * the server-rendered card already shows it confirmed. The reload URL carries `refreshed=1`,
 * and that marker (not browser storage) is what prevents a second reload when the server read
 * lags. A rejected first charge offers ONE explicit button that starts a new checkout for the
 * same option, reusing the declared payer email (or asking for it).
 */
export function SubscriptionReturn({
    locale,
    subscriptionId,
    initialStatus,
    billingOptionId,
    accountEmail,
    declaredPayerEmail,
    attemptPlanName,
    controlsSections = false,
    cardConfirmed = false,
    alreadyRefreshed = false,
    refreshPage = () =>
        window.location.replace(withReturnRefreshedParam({ href: window.location.href }))
}: SubscriptionReturnProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const [status, setStatus] = useState<string | null>(initialStatus);
    const [attempt, setAttempt] = useState(0);
    const [timedOut, setTimedOut] = useState(false);
    const [tabVisible, setTabVisible] = useState(
        () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
    );
    const [retryMessageKey, setRetryMessageKey] = useState<string | null>(null);
    const [retrying, setRetrying] = useState(false);
    const refreshFiredRef = useRef(false);
    const pollStartedAtRef = useRef<number | null>(null);
    const [typedEmail, setTypedEmail] = useState(declaredPayerEmail ?? accountEmail);
    const [emailError, setEmailError] = useState(false);
    const retryingRef = useRef(false);
    const emailInputId = useId();
    const needsEmailField = retryNeedsEmailField({ declaredPayerEmail });
    const view: ReturnView = resolveReturnView({ status, pollsExhausted: timedOut });
    // HOS-2767 AC-2: the server-rendered card still shows the attempt before its payment. Its
    // actions stay hidden until a load whose card matches; after the one automatic refresh the
    // person gets a refresh button instead of a second reload.
    const staleCard = controlsSections && view === 'confirmed' && !cardConfirmed;

    useEffect(() => {
        if (
            view !== 'confirmed' ||
            !controlsSections ||
            alreadyRefreshed ||
            cardConfirmed ||
            refreshFiredRef.current
        )
            return;
        // Hide the pre-payment sections BEFORE navigating, so the stale snapshot is never
        // painted while the reload starts (HOS-2054). The ref keeps the effect below from
        // un-hiding them in this same commit.
        refreshFiredRef.current = true;
        document
            .querySelector<HTMLElement>('[data-subscription-sections]')
            ?.setAttribute('hidden', '');
        refreshPage();
    }, [alreadyRefreshed, cardConfirmed, controlsSections, refreshPage, view]);

    useEffect(() => {
        if (!controlsSections) return;
        const sections = document.querySelector<HTMLElement>('[data-subscription-sections]');
        if (!sections) return;

        sections.toggleAttribute('hidden', view === 'processing' || staleCard);
        return () => sections.removeAttribute('hidden');
    }, [controlsSections, staleCard, view]);

    useEffect(() => {
        const onVisibility = () => setTabVisible(document.visibilityState !== 'hidden');
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, []);

    // The deadline starts when the page mounts, visible or not, and holds even while a read
    // hangs: past it the actions come back. Visibility gates only the reads below.
    useEffect(() => {
        if (view !== 'processing') return;
        pollStartedAtRef.current ??= nowMs();
        const remaining = pollStartedAtRef.current + RETURN_POLL_TIMEOUT_MS - nowMs();
        if (remaining <= 0) {
            setTimedOut(true);
            return;
        }
        const deadlineTimer = window.setTimeout(() => setTimedOut(true), remaining);
        return () => window.clearTimeout(deadlineTimer);
    }, [view]);

    useEffect(() => {
        if (view !== 'processing' || !tabVisible || pollStartedAtRef.current === null) return;
        const deadline = pollStartedAtRef.current + RETURN_POLL_TIMEOUT_MS;
        const remaining = deadline - nowMs();
        if (remaining <= 0) return;
        let stopped = false;
        const timer = window.setTimeout(
            async () => {
                try {
                    const result = await billingSubscriptionApi.read({ subscriptionId });
                    if (stopped) return;
                    if (result.ok) setStatus(result.data.status);
                } catch {
                    // Keep the last known status; the bounded poll simply moves on.
                }
                if (stopped) return;
                if (nowMs() >= deadline) setTimedOut(true);
                else setAttempt((current) => current + 1);
            },
            Math.min(returnPollDelayMs({ attempt }), remaining)
        );
        return () => {
            stopped = true;
            window.clearTimeout(timer);
        };
    }, [attempt, view, tabVisible, subscriptionId]);

    // bfcache: coming back from Mercado Pago with the Back button restores this page
    // frozen with the retry button locked. Unlock it when the page is shown again.
    useEffect(() => {
        const onPageShow = (event: PageTransitionEvent) => {
            if (!event.persisted) return;
            retryingRef.current = false;
            setRetrying(false);
        };
        window.addEventListener('pageshow', onPageShow);
        return () => window.removeEventListener('pageshow', onPageShow);
    }, []);

    const onRetry = async () => {
        if (retryingRef.current || !billingOptionId) return;
        const email = resolveRetryPayerEmail({ declaredPayerEmail, typed: typedEmail });
        if (!email.ok) {
            setEmailError(true);
            return;
        }
        retryingRef.current = true;
        setRetrying(true);
        setRetryMessageKey(null);
        const outcome = await retryCheckout({
            start: billingSubscriptionApi.start,
            billingOptionId,
            payerEmail: email.email
        });
        if (outcome.kind === 'redirect') {
            // Stay locked: the browser is leaving for Mercado Pago.
            window.location.href = outcome.url;
            return;
        }
        setRetryMessageKey(
            resolveEmailRefusalMessageKey({
                messageKey: outcome.rejection.messageKey,
                email: email.email
            })
        );
        retryingRef.current = false;
        setRetrying(false);
    };

    const recheck = (
        <button
            type="button"
            className={styles.action}
            onClick={() => window.location.reload()}
        >
            {t(
                view === 'unknown'
                    ? 'billing.checkout.return.unknown.refresh'
                    : 'billing.checkout.return.stillProcessing.refresh'
            )}
        </button>
    );
    return (
        <PurchaseStatusPanel
            title={t(`billing.checkout.return.${view}.title`)}
            confirmed={view === 'confirmed'}
            data-testid="subscription-return"
            data-subscription-id={subscriptionId}
            data-view={view}
        >
            <p>{t(`billing.checkout.return.${view}.body`)}</p>
            {view === 'rejected' && attemptPlanName && (
                <p data-testid="subscription-return-attempt-plan">
                    {t('billing.checkout.return.rejected.attemptPlan', undefined, {
                        plan: attemptPlanName
                    })}
                </p>
            )}
            {view === 'rejected' && billingOptionId && needsEmailField && (
                <div className={styles.field}>
                    <label htmlFor={emailInputId}>
                        {t('billing.checkout.signup.payerEmail.label')}
                    </label>
                    <p
                        id={`${emailInputId}-hint`}
                        className={styles.emailHint}
                    >
                        {t('billing.checkout.signup.payerEmail.hint')}
                    </p>
                    <input
                        id={emailInputId}
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        data-testid="subscription-return-payer-email"
                        value={typedEmail}
                        aria-invalid={emailError}
                        aria-describedby={`${emailInputId}-hint ${emailInputId}-plus${emailError ? ` ${emailInputId}-error` : ''}`}
                        onChange={(event) => {
                            setTypedEmail(event.currentTarget.value);
                            setEmailError(false);
                        }}
                    />
                    <PayerEmailPlusWarning
                        id={`${emailInputId}-plus`}
                        locale={locale}
                        value={typedEmail}
                        testId="subscription-return-plus-warning"
                    />
                    {emailError && (
                        <p
                            id={`${emailInputId}-error`}
                            role="alert"
                        >
                            {t('billing.checkout.signup.payerEmail.invalid')}
                        </p>
                    )}
                </div>
            )}
            {view === 'rejected' && billingOptionId && (
                <button
                    type="button"
                    className={styles.action}
                    data-testid="subscription-return-retry"
                    disabled={retrying}
                    onClick={onRetry}
                >
                    {retrying
                        ? t('billing.checkout.return.rejected.retrying')
                        : t('billing.checkout.return.rejected.retry')}
                </button>
            )}
            {view === 'stillProcessing' && (
                <p
                    className={styles.warning}
                    data-testid="subscription-return-dont-cancel"
                >
                    {t('billing.checkout.return.stillProcessing.dontCancel')}
                </p>
            )}
            {staleCard && alreadyRefreshed && (
                <>
                    <p data-testid="subscription-return-stale-card">
                        {t('billing.checkout.return.confirmed.staleCard')}
                    </p>
                    <button
                        type="button"
                        className={styles.action}
                        data-testid="subscription-return-refresh"
                        onClick={() => window.location.reload()}
                    >
                        {t('billing.checkout.return.confirmed.refresh')}
                    </button>
                </>
            )}
            {view === 'confirmed' && !staleCard && (
                <ReferralInviteCard
                    locale={locale}
                    variant="afterPayment"
                />
            )}
            {retryMessageKey && <p role="alert">{t(retryMessageKey)}</p>}
            {(view === 'stillProcessing' || view === 'unknown') && recheck}
        </PurchaseStatusPanel>
    );
}
