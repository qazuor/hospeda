import { useEffect, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { PayerEmailInput } from '@/components/billing/PayerEmailInput';
import { useAgreementAuthorize } from '@/hooks/use-agreement-authorize';
import { agreementLinksApi } from '@/lib/api/endpoints-public-agreement-links';
import { resolveDeclaredPayerEmail } from '@/lib/billing/signup-checkout';
import { createT, type SupportedLocale } from '@/lib/i18n';
import styles from './AgreementLinkPage.module.css';

/** Session-blind CARD authorization. The parent retains the bearer token only in memory. */
export function AgreementLinkAuthorize({
    pending,
    locale,
    readToken,
    onGone,
    onAuthorized
}: {
    readonly pending: boolean;
    readonly locale: SupportedLocale;
    readonly readToken: () => string;
    readonly onGone: () => void;
    readonly onAuthorized?: (url: string) => void;
}) {
    const t = createT(locale);
    const [email, setEmail] = useState('');
    const [replacing, setReplacing] = useState(false);
    const [invalid, setInvalid] = useState(false);
    const [submittedEmail, setSubmittedEmail] = useState('');
    const flow = useAgreementAuthorize({
        surface: 'link',
        ...(onAuthorized ? { redirect: onAuthorized } : {}),
        authorize: async () => {
            const result = await agreementLinksApi.authorize({
                token: readToken(),
                ...(!pending || replacing || flow.showEmail ? { payerEmail: email.trim() } : {})
            });
            // Before this form draws anything: the dead-link notice never sits next to the terms.
            if (!result.ok && (result.error.status === 404 || result.error.status === 410))
                onGone();
            return result;
        }
    });
    const showEmail = !pending || replacing || flow.showEmail;
    useEffect(() => {
        if (flow.clearEmail) setEmail('');
    }, [flow.clearEmail]);
    useEffect(() => {
        if (replacing) flow.emailInputRef.current?.focus();
    }, [replacing, flow.emailInputRef]);
    const refused =
        flow.error?.kind === 'email_rejected'
            ? flow.error.messageKey.endsWith('payerSiteMismatch')
                ? 'PAYER_SITE_MISMATCH'
                : 'PAYER_EMAIL_NOT_ACCEPTED'
            : null;
    if (flow.error?.retryable === false) {
        return <p role="status">{t(flow.error.messageKey)}</p>;
    }
    return (
        <form
            className={styles.form}
            noValidate
            onSubmit={(event) => {
                event.preventDefault();
                if (flow.disabled) return;
                if (showEmail && !resolveDeclaredPayerEmail({ value: email }).ok) {
                    setInvalid(true);
                    flow.emailInputRef.current?.focus();
                    return;
                }
                setInvalid(false);
                setSubmittedEmail(email.trim());
                setEmail(email.trim());
                void flow.submit();
            }}
        >
            {showEmail && (
                <PayerEmailInput
                    locale={locale}
                    inputRef={flow.emailInputRef}
                    value={email}
                    invalid={invalid}
                    required
                    refused={refused}
                    refusedHasPlus={submittedEmail.includes('+')}
                    onChange={(value) => {
                        setEmail(value);
                        setInvalid(false);
                    }}
                    onBlur={(value) => setEmail(value.trim())}
                />
            )}
            {flow.error && flow.error.kind !== 'email_rejected' && (
                <p role="alert">{t(flow.error.messageKey)}</p>
            )}
            <Button
                type="submit"
                disabled={flow.disabled}
            >
                {t(
                    flow.error?.kind === 'processing'
                        ? flow.retryLabelKey
                        : flow.disabled
                          ? flow.processingTitleKey
                          : pending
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
                        setEmail('');
                        setReplacing(true);
                    }}
                >
                    {t('billing.agreements.checkout.useAnotherEmail')}
                </Button>
            )}
        </form>
    );
}
