import { useEffect, useState } from 'react';
import { PayerEmailInput } from '@/components/billing/PayerEmailInput';
import { useAgreementAuthorize } from '@/hooks/use-agreement-authorize';
import { agreementsApi } from '@/lib/api/endpoints-protected-agreements';
import type { AgreedPlanEntry } from '@/lib/billing/agreed-plan-view';
import { resolveDeclaredPayerEmail } from '@/lib/billing/signup-checkout';
import { useRememberedPayerEmail } from '@/lib/billing/use-remembered-payer-email';
import { createT, type SupportedLocale } from '@/lib/i18n';
import { Button } from '../ui';
import styles from './AgreedPlanCard.module.css';

/** The account-only authorization form; pending checkouts never receive an implicit email. */
export function AgreementAuthorizeForm({
    entry,
    locale,
    accountEmail,
    onAuthorized,
    onInFlightChange
}: {
    readonly entry: AgreedPlanEntry;
    readonly locale: SupportedLocale;
    readonly accountEmail: string;
    readonly onAuthorized?: (url: string) => void;
    /** Whether a request is running or its checkout is opening: unmounting then loses the answer. */
    readonly onInFlightChange?: (inFlight: boolean) => void;
}) {
    const t = createT(locale);
    const { rememberedEmail } = useRememberedPayerEmail();
    const pending = entry.payer?.checkoutPending === true;
    const [editedEmail, setEditedEmail] = useState<string | null>(null);
    const [replacing, setReplacing] = useState(false);
    const [invalid, setInvalid] = useState(false);
    const [attempted, setAttempted] = useState(false);
    const [submittedEmail, setSubmittedEmail] = useState('');
    const email = editedEmail ?? (pending ? '' : (rememberedEmail ?? accountEmail));
    const flow = useAgreementAuthorize({
        surface: 'account',
        ...(onAuthorized ? { redirect: onAuthorized } : {}),
        authorize: () =>
            agreementsApi.authorize({
                agreementId: entry.agreementId,
                versionId: entry.version.versionId,
                ...(!pending || replacing || flow.showEmail ? { payerEmail: email.trim() } : {})
            })
    });
    const showEmail = !pending || replacing || flow.showEmail;
    useEffect(() => {
        if (flow.clearEmail) setEditedEmail('');
    }, [flow.clearEmail]);
    useEffect(() => {
        if (replacing) flow.emailInputRef.current?.focus();
    }, [replacing, flow.emailInputRef]);
    const inFlight = flow.status === 'submitting' || flow.status === 'redirecting';
    useEffect(() => onInFlightChange?.(inFlight), [inFlight, onInFlightChange]);
    const storedCause = attempted ? null : entry.payer?.rejectionCause;
    const refused =
        flow.error?.kind === 'email_rejected'
            ? flow.error.messageKey.endsWith('payerSiteMismatch')
                ? 'PAYER_SITE_MISMATCH'
                : 'PAYER_EMAIL_NOT_ACCEPTED'
            : storedCause === 'PAYER_EMAIL_NOT_ACCEPTED' || storedCause === 'PAYER_SITE_MISMATCH'
              ? storedCause
              : null;
    const blocked = entry.authorize?.allowed === false ? entry.authorize : null;
    const disabled = Boolean(blocked) || flow.disabled || flow.error?.retryable === false;
    if (entry.version.paymentMethod !== 'CARD' || entry.status !== 'OFFERED') return null;
    if (blocked) {
        return (
            <div className={styles.form}>
                <Button disabled>{t('billing.agreements.checkout.authorize')}</Button>
            </div>
        );
    }
    return (
        <form
            className={styles.form}
            noValidate
            onSubmit={(event) => {
                event.preventDefault();
                if (disabled) return;
                if (showEmail && !resolveDeclaredPayerEmail({ value: email }).ok) {
                    setInvalid(true);
                    flow.emailInputRef.current?.focus();
                    return;
                }
                setInvalid(false);
                setAttempted(true);
                setSubmittedEmail(email.trim());
                setEditedEmail(email.trim());
                void flow.submit();
            }}
        >
            {entry.payer?.declaredPayerEmailMasked && <p>{entry.payer.declaredPayerEmailMasked}</p>}
            {showEmail && (
                <PayerEmailInput
                    locale={locale}
                    inputRef={flow.emailInputRef}
                    value={email}
                    invalid={invalid}
                    required
                    refused={refused}
                    refusedHasPlus={attempted && submittedEmail.includes('+')}
                    onChange={(value) => {
                        setEditedEmail(value);
                        setInvalid(false);
                    }}
                    onBlur={(value) =>
                        setEditedEmail((previous) => (previous === null ? null : value.trim()))
                    }
                />
            )}
            {flow.error && flow.error.kind !== 'email_rejected' && (
                <div role="alert">
                    {flow.error.kind === 'processing' && <p>{t(flow.processingTitleKey)}</p>}
                    {flow.error.messageKey !== flow.processingTitleKey && (
                        <p>{t(flow.error.messageKey)}</p>
                    )}
                </div>
            )}
            {!attempted && storedCause === 'CREATION_FAILED' && (
                <p role="alert">{t('billing.checkout.signup.rejection.providerRejected')}</p>
            )}
            <Button
                type="submit"
                disabled={disabled}
            >
                {t(
                    flow.error?.kind === 'processing'
                        ? flow.retryLabelKey
                        : flow.disabled
                          ? flow.processingTitleKey
                          : pending && !showEmail
                            ? 'billing.agreements.checkout.continue'
                            : 'billing.agreements.checkout.authorize'
                )}
            </Button>
            {pending && !showEmail && (
                <Button
                    type="button"
                    variant="secondary"
                    disabled={flow.disabled}
                    onClick={() => {
                        setEditedEmail('');
                        setReplacing(true);
                    }}
                >
                    {t('billing.agreements.checkout.useAnotherEmail')}
                </Button>
            )}
        </form>
    );
}
