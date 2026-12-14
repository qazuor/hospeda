/**
 * @file PayerEmailPlusWarning.tsx
 * @description An inline warning under any payer email field when the typed email contains `+`
 * (HOS-3021). Mercado Pago refuses such emails, so the person is told before submitting. It is a
 * warning and never a block: Mercado Pago may change that behaviour, and submit stays enabled.
 *
 * The container is ALWAYS rendered, as a polite live region, so a screen reader announces the
 * note when it appears; the input lists its `id` in `aria-describedby`.
 */
import { useMemo } from 'react';
import { payerEmailHasPlus } from '@/lib/billing/signup-checkout';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './PayerEmailPlusWarning.module.css';

/** Props of {@link PayerEmailPlusWarning}. */
export interface PayerEmailPlusWarningProps {
    readonly locale: SupportedLocale;
    /** DOM id of the live region; the input lists it in `aria-describedby`. */
    readonly id: string;
    /** The email as typed. */
    readonly value: string;
    /** Test hook of the rendered note. */
    readonly testId?: string;
}

/**
 * Render the `+` warning inside its live region.
 *
 * @param props - See {@link PayerEmailPlusWarningProps}.
 * @returns The live region, holding the warning only while the email has `+`.
 */
export function PayerEmailPlusWarning({
    locale,
    id,
    value,
    testId = 'payer-email-plus-warning'
}: PayerEmailPlusWarningProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    return (
        <div
            id={id}
            aria-live="polite"
        >
            {payerEmailHasPlus({ value }) && (
                <p
                    className={styles.warning}
                    data-testid={testId}
                >
                    {t('billing.checkout.signup.payerEmail.plusWarning')}
                </p>
            )}
        </div>
    );
}
