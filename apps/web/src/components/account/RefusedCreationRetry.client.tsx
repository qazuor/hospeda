/**
 * @file RefusedCreationRetry.client.tsx
 * @description The fix, in place, for a signup Mercado Pago refused to create (HOS-2728).
 *
 * - The provider did not accept the payer email: it says which one, offers a field for the
 *   email of the person's Mercado Pago account and «Probar de nuevo».
 * - Any other refusal: it says the payment could not be created and offers «Probar de nuevo»
 *   with the email the attempt already declared.
 *
 * «Probar de nuevo» starts the SAME option again (`retryCheckout`, the HOS-1732 flow): the API
 * recreates the authorization on the same pending row, so no second subscription appears. The
 * card around it keeps «Cancelar este intento» and the support line. When the attempt is NOT
 * cancellable (an earlier refusal left an unknown outcome at the provider), the copy never
 * tells the person to cancel: it says to retry the same option or write to support.
 */
import { useId, useState } from 'react';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import type { PendingAuthorizationRejection } from '@/lib/billing/pending-authorization';
import {
    isPayerEmailCause,
    payerEmailHasPlus,
    resolveDeclaredPayerEmail
} from '@/lib/billing/signup-checkout';
import { retryCheckout } from '@/lib/billing/subscription-return';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { PayerEmailPlusWarning } from '../billing/PayerEmailPlusWarning';
import { Alert, Button, Field, TextInput } from './ui';

/** Props of {@link RefusedCreationRetry}. */
export interface RefusedCreationRetryProps {
    /** Why the provider refused, and what a retry needs. */
    readonly rejection: PendingAuthorizationRejection;
    /** The server says S40 accepts the cancellation; otherwise the copy never mentions it. */
    readonly cancellable: boolean;
    readonly locale: SupportedLocale;
}

const KEY = 'account.subscription.mine.pendingAuthorization.rejection';

/**
 * Explain a refused creation and retry it on the same row.
 *
 * @param props - See {@link RefusedCreationRetryProps}.
 * @returns The notice, the email field when the email is what failed, and the retry button.
 */
export function RefusedCreationRetry({
    rejection,
    cancellable,
    locale
}: RefusedCreationRetryProps) {
    const { t } = createTranslations(locale);
    const fieldId = useId();
    const plusId = useId();
    // The email the provider refused last: the stored one, then whatever a retry declared.
    const [refusedEmail, setRefusedEmail] = useState<string | null>(
        isPayerEmailCause(rejection.cause) ? rejection.payerEmail : null
    );
    const [emailCase, setEmailCase] = useState(isPayerEmailCause(rejection.cause));
    // Which email refusal the card shows (HOS-3021): the stored cause, then the newest retry's.
    const [cause, setCause] = useState(rejection.cause);
    const siteCase = emailCase && cause === 'PAYER_SITE_MISMATCH';
    // Without a declared email (an old row) a retry needs one typed, whatever the cause.
    const askEmail = emailCase || rejection.payerEmail === null;
    const [typed, setTyped] = useState(rejection.payerEmail ?? '');
    const [invalid, setInvalid] = useState(false);
    const [retrying, setRetrying] = useState(false);
    const [messageKey, setMessageKey] = useState<string | null>(null);

    async function retry() {
        if (retrying) return;
        const email = resolveDeclaredPayerEmail({
            value: askEmail ? typed : rejection.payerEmail
        });
        if (!email.ok) {
            setInvalid(true);
            return;
        }
        setRetrying(true);
        setMessageKey(null);
        const outcome = await retryCheckout({
            start: billingSubscriptionApi.start,
            billingOptionId: rejection.billingOptionId,
            payerEmail: email.email
        });
        if (outcome.kind === 'redirect') {
            // Stay locked: the browser is leaving for Mercado Pago.
            window.location.href = outcome.url;
            return;
        }
        if (isPayerEmailCause(outcome.rejection.cause)) {
            setEmailCase(true);
            setCause(outcome.rejection.cause ?? 'PAYER_EMAIL_NOT_ACCEPTED');
            setRefusedEmail(email.email);
        } else {
            setMessageKey(outcome.rejection.messageKey);
        }
        setRetrying(false);
    }

    return (
        <div
            data-testid="my-subscription-pending-rejection"
            data-cause={
                emailCase
                    ? siteCase
                        ? 'PAYER_SITE_MISMATCH'
                        : 'PAYER_EMAIL_NOT_ACCEPTED'
                    : 'CREATION_FAILED'
            }
        >
            <Alert
                tone="warning"
                locale={locale}
                title={t(
                    siteCase
                        ? `${KEY}.siteTitle`
                        : emailCase
                          ? `${KEY}.emailTitle`
                          : `${KEY}.failedTitle`
                )}
            >
                {emailCase
                    ? refusedEmail
                        ? t(
                              `${KEY}.${siteCase ? 'siteBody' : payerEmailHasPlus({ value: refusedEmail }) ? 'emailBodyPlus' : 'emailBody'}`,
                              undefined,
                              {
                                  email: refusedEmail
                              }
                          )
                        : t(`${KEY}.${siteCase ? 'siteBodyUnknown' : 'emailBodyUnknown'}`)
                    : t(cancellable ? `${KEY}.failedBody` : `${KEY}.failedBodySupport`)}
            </Alert>
            {askEmail && (
                <Field
                    label={t(`${KEY}.emailLabel`)}
                    locale={locale}
                    id={fieldId}
                    error={invalid ? t(`${KEY}.emailInvalid`) : undefined}
                >
                    <TextInput
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        value={typed}
                        invalid={invalid}
                        aria-describedby={plusId}
                        data-testid="my-subscription-pending-retry-email"
                        onChange={(event) => {
                            setTyped(event.target.value);
                            setInvalid(false);
                        }}
                    />
                </Field>
            )}
            {askEmail && (
                <PayerEmailPlusWarning
                    id={plusId}
                    locale={locale}
                    value={typed}
                    testId="my-subscription-pending-retry-plus-warning"
                />
            )}
            {messageKey && (
                <p
                    role="alert"
                    data-testid="my-subscription-pending-retry-error"
                >
                    {t(messageKey)}
                </p>
            )}
            <Button
                size="md"
                data-testid="my-subscription-pending-retry"
                disabled={retrying}
                onClick={() => void retry()}
            >
                {t(retrying ? `${KEY}.retrying` : `${KEY}.retry`)}
            </Button>
        </div>
    );
}
