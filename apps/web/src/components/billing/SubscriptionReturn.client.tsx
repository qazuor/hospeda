import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import {
    RETURN_POLL_MAX_ATTEMPTS,
    type ReturnView,
    resolveRetryPayerEmail,
    resolveReturnView,
    retryCheckout,
    retryNeedsEmailField,
    returnPollDelayMs,
    shouldPollAgain
} from '@/lib/billing/subscription-return';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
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
    /** Page refresh callback; defaults to reloading the current URL. */
    readonly refreshPage?: () => void;
}

/** Session marker preventing a confirmed return from reloading after navigation. */
function refreshedStorageKey(subscriptionId: string): string {
    return `hospeda:subscriptionReturn:refreshed:${subscriptionId}`;
}

/**
 * Result screen shown after the payer returns from Mercado Pago.
 *
 * Reads the real status; while the webhook has not arrived it re-reads on a
 * bounded, backing-off schedule (`returnPollDelayMs`). For that whole check the
 * subscription sections stay hidden, so the card's «Terminar el pago» and
 * «Cancelar este intento» cannot be pressed by someone who already paid
 * (HOS-2767); past the limit they come back with a warning not to cancel. A rejected first charge offers ONE explicit button that
 * starts a new checkout for the same option, reusing the declared payer email
 * (or asking for it). There are no automatic retries. The confirmed refresh
 * marker lives in sessionStorage because SSR and the browser read status via
 * different API URLs; a lagging SSR read after reload must never start a reload
 * loop. When browser storage is blocked the page does not refresh at all.
 */
export function SubscriptionReturn({
    locale,
    subscriptionId,
    initialStatus,
    billingOptionId,
    accountEmail,
    declaredPayerEmail,
    attemptPlanName,
    refreshPage = () => window.location.reload()
}: SubscriptionReturnProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const [status, setStatus] = useState<string | null>(initialStatus);
    const [attempt, setAttempt] = useState(0);
    const [retryMessageKey, setRetryMessageKey] = useState<string | null>(null);
    const [retrying, setRetrying] = useState(false);
    const refreshFiredRef = useRef(false);
    const [typedEmail, setTypedEmail] = useState(declaredPayerEmail ?? accountEmail);
    const [emailError, setEmailError] = useState(false);
    const retryingRef = useRef(false);
    const refreshedAfterConfirmationRef = useRef(
        resolveReturnView({ status: initialStatus, pollsExhausted: false }) === 'confirmed'
    );
    const emailInputId = useId();
    const needsEmailField = retryNeedsEmailField({ declaredPayerEmail });
    const view: ReturnView = resolveReturnView({
        status,
        pollsExhausted: attempt >= RETURN_POLL_MAX_ATTEMPTS
    });

    useEffect(() => {
        if (view !== 'confirmed' || refreshedAfterConfirmationRef.current) return;

        const storageKey = refreshedStorageKey(subscriptionId);
        try {
            if (window.sessionStorage.getItem(storageKey) !== null) {
                refreshedAfterConfirmationRef.current = true;
                return;
            }
        } catch {
            // An unreadable marker cannot stop the next load either: never refresh.
            refreshedAfterConfirmationRef.current = true;
            return;
        }

        // Persist before navigating: SSR may still report a lagging status after
        // reload even though the browser API confirmed the subscription. Without a
        // marker that survives the reload, a refresh could repeat on every load, so
        // when storage is unavailable the page skips the refresh entirely: the
        // banner still says "confirmed" and a manual reload shows the rest.
        refreshedAfterConfirmationRef.current = true;
        try {
            window.sessionStorage.setItem(storageKey, '1');
            // Read it back: only a marker that is actually stored can stop the next load.
            if (window.sessionStorage.getItem(storageKey) !== '1') return;
        } catch {
            return;
        }
        // Hide the pre-payment sections BEFORE navigating, so the stale snapshot is
        // never painted while the reload starts (HOS-2054). The ref keeps the
        // effect below from un-hiding them in this same commit.
        refreshFiredRef.current = true;
        document
            .querySelector<HTMLElement>('[data-subscription-sections]')
            ?.setAttribute('hidden', '');
        refreshPage();
    }, [refreshPage, subscriptionId, view]);

    useEffect(() => {
        const sections = document.querySelector<HTMLElement>('[data-subscription-sections]');
        if (!sections) return;

        const busy = view === 'processing' || (view === 'confirmed' && refreshFiredRef.current);
        sections.toggleAttribute('hidden', busy);
        return () => sections.removeAttribute('hidden');
    }, [view]);

    useEffect(() => {
        if (!shouldPollAgain({ view, attempt })) return;
        const timer = window.setTimeout(async () => {
            try {
                const result = await billingSubscriptionApi.read({ subscriptionId });
                if (result.ok) setStatus(result.data.status);
            } catch {
                // Keep the last known status; the bounded poll simply moves on.
            }
            setAttempt((current) => current + 1);
        }, returnPollDelayMs({ attempt }));
        return () => window.clearTimeout(timer);
    }, [attempt, view, subscriptionId]);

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
        setRetryMessageKey(outcome.rejection.messageKey);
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
        <section
            className={`${styles.panel} ${view === 'confirmed' ? styles.confirmed : ''}`}
            data-testid="subscription-return"
            data-subscription-id={subscriptionId}
            data-view={view}
            aria-live="polite"
        >
            <h2>{t(`billing.checkout.return.${view}.title`)}</h2>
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
                        aria-describedby={`${emailInputId}-hint${emailError ? ` ${emailInputId}-error` : ''}`}
                        onChange={(event) => {
                            setTypedEmail(event.currentTarget.value);
                            setEmailError(false);
                        }}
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
            {retryMessageKey && <p role="alert">{t(retryMessageKey)}</p>}
            {(view === 'stillProcessing' || view === 'unknown') && recheck}
        </section>
    );
}
