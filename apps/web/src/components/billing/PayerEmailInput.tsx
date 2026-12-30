/**
 * @file PayerEmailInput.tsx
 * @description The payer email field of the signup checkout: label, hint, the field and its two
 * notes (an invalid address, or the address Mercado Pago refused, HOS-2728). Split out of
 * `SignupCheckout.client.tsx` so the island stays under the file-size limit; the island owns
 * every state and this only renders it.
 */
import { type RefObject, useId, useMemo } from 'react';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { PayerEmailPlusWarning } from './PayerEmailPlusWarning';
import styles from './SignupCheckout.module.css';

/** Props of {@link PayerEmailInput}. */
export interface PayerEmailInputProps {
    readonly locale: SupportedLocale;
    /** Lets the island focus the field (after "change email", or after a refusal). */
    readonly inputRef: RefObject<HTMLInputElement | null>;
    readonly value: string;
    /** The typed value is not a valid address. */
    readonly invalid: boolean;
    /** Mark the account agreement field as required without changing other checkout surfaces. */
    readonly required?: boolean;
    /** Mercado Pago refused the address the last attempt declared (HOS-2728), and why. */
    readonly refused: 'PAYER_EMAIL_NOT_ACCEPTED' | 'PAYER_SITE_MISMATCH' | null;
    /** The refused email contains «+»: only then does the notice blame it (HOS-3021). */
    readonly refusedHasPlus?: boolean;
    readonly onChange: (value: string) => void;
    readonly onBlur: (value: string) => void;
}

/**
 * Render the payer email field with its notes, each wired to the field's description.
 *
 * @param props - See {@link PayerEmailInputProps}.
 * @returns The field block.
 */
export function PayerEmailInput({
    locale,
    inputRef,
    value,
    invalid,
    required,
    refused,
    refusedHasPlus = false,
    onChange,
    onBlur
}: PayerEmailInputProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const inputId = useId();
    const helpId = useId();
    const refusedId = useId();
    const errorId = useId();
    const plusId = useId();
    const describedBy = [
        helpId,
        refused === null ? null : refusedId,
        plusId,
        invalid ? errorId : null
    ]
        .filter(Boolean)
        .join(' ');
    return (
        <div className={styles.payerEmailField}>
            <label
                className={styles.payerEmailLabel}
                htmlFor={inputId}
            >
                {t('billing.checkout.signup.payerEmail.label')}
            </label>
            <p
                className={styles.payerEmailHint}
                id={helpId}
            >
                {t('billing.checkout.signup.payerEmail.hint')}
            </p>
            {refused !== null && (
                <p
                    className={styles.payerEmailError}
                    id={refusedId}
                    role="alert"
                    data-testid="signup-checkout-payer-email-refused"
                >
                    {t(
                        refused === 'PAYER_SITE_MISMATCH'
                            ? 'billing.checkout.signup.rejection.payerSiteMismatch'
                            : refusedHasPlus
                              ? 'billing.checkout.signup.rejection.payerEmailNotAcceptedPlus'
                              : 'billing.checkout.signup.rejection.payerEmailNotAccepted'
                    )}
                </p>
            )}
            <input
                id={inputId}
                ref={inputRef}
                className={styles.payerEmailInput}
                type="email"
                required={required}
                inputMode="email"
                autoComplete="email"
                data-testid="signup-checkout-payer-email"
                value={value}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => onChange(event.currentTarget.value)}
                onBlur={(event) => onBlur(event.currentTarget.value)}
            />
            <PayerEmailPlusWarning
                id={plusId}
                locale={locale}
                value={value}
                testId="signup-checkout-payer-email-plus-warning"
            />
            {invalid && (
                <p
                    className={styles.payerEmailError}
                    id={errorId}
                    role="alert"
                >
                    {t('billing.checkout.signup.payerEmail.invalid')}
                </p>
            )}
        </div>
    );
}
