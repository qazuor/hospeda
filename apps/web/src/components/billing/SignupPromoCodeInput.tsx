/**
 * @file SignupPromoCodeInput.tsx
 * @description The optional promo-code field of the signup checkout (HOS-3104). The island owns
 * the value and the refusal; this only renders them, with the refusal tied to the field.
 */
import { useId, useMemo } from 'react';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './SignupCheckout.module.css';

/** Props of {@link SignupPromoCodeInput}. */
export interface SignupPromoCodeInputProps {
    readonly locale: SupportedLocale;
    readonly value: string;
    /** Message key of the refusal of the typed code, or null when there is none. */
    readonly errorKey: string | null;
    readonly disabled?: boolean;
    /** True while the summary shows the preview of the typed code (HOS-3143). */
    readonly applied?: boolean;
    /** True while the preview of the typed code is being read. */
    readonly applying?: boolean;
    readonly onChange: (value: string) => void;
    /** Preview the typed code on the summary; the button is shown only with this handler. */
    readonly onApply?: () => void;
}

/**
 * Render the optional promo-code field with its hint and its refusal.
 *
 * @param props - See {@link SignupPromoCodeInputProps}.
 */
export function SignupPromoCodeInput({
    locale,
    value,
    errorKey,
    disabled = false,
    applied = false,
    applying = false,
    onChange,
    onApply
}: SignupPromoCodeInputProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const inputId = useId();
    const hintId = useId();
    const errorId = useId();
    return (
        <div className={styles.payerEmailField}>
            <label
                className={styles.payerEmailLabel}
                htmlFor={inputId}
            >
                {t('billing.checkout.signup.promoCode.label')}
            </label>
            <p
                className={styles.payerEmailHint}
                id={hintId}
            >
                {t('billing.checkout.signup.promoCode.hint')}
            </p>
            <div className={styles.promoCodeRow}>
                <input
                    id={inputId}
                    className={styles.payerEmailInput}
                    type="text"
                    name="promoCode"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={64}
                    data-testid="signup-checkout-promo-code"
                    value={value}
                    disabled={disabled}
                    aria-invalid={errorKey !== null}
                    aria-describedby={errorKey === null ? hintId : `${hintId} ${errorId}`}
                    onChange={(event) => onChange(event.currentTarget.value)}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter' && onApply) {
                            event.preventDefault();
                            onApply();
                        }
                    }}
                />
                {onApply && (
                    <button
                        type="button"
                        className={styles.promoApply}
                        data-testid="signup-checkout-promo-apply"
                        disabled={disabled || applying || value.trim() === ''}
                        onClick={onApply}
                    >
                        {applying
                            ? t('billing.checkout.signup.promoCode.applying')
                            : t('billing.checkout.signup.promoCode.apply')}
                    </button>
                )}
            </div>
            {applied && errorKey === null && (
                <p
                    className={styles.promoApplied}
                    role="status"
                    data-testid="signup-checkout-promo-code-applied"
                >
                    {t('billing.checkout.signup.promoCode.applied')}
                </p>
            )}
            {errorKey !== null && (
                <p
                    className={styles.payerEmailError}
                    id={errorId}
                    role="alert"
                    data-testid="signup-checkout-promo-code-error"
                >
                    {t(errorKey)}
                </p>
            )}
        </div>
    );
}
