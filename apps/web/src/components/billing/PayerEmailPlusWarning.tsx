/**
 * @file PayerEmailPlusWarning.tsx
 * @description An inline warning under any payer email field when the typed email contains `+`
 * (HOS-3021). Mercado Pago refuses such emails, so the person is told before submitting. It is a
 * warning and never a block: Mercado Pago may change that behaviour, and submit stays enabled.
 */
import { useMemo } from 'react';
import { payerEmailHasPlus } from '@/lib/billing/signup-checkout';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './PayerEmailPlusWarning.module.css';

/** Props of {@link PayerEmailPlusWarning}. */
export interface PayerEmailPlusWarningProps {
    readonly locale: SupportedLocale;
    /** The email as typed. */
    readonly value: string;
    /** Test hook of the rendered note. */
    readonly testId?: string;
}

/**
 * Render the `+` warning, or nothing when the email has no `+`.
 *
 * @param props - See {@link PayerEmailPlusWarningProps}.
 * @returns The warning note, or `null`.
 */
export function PayerEmailPlusWarning({
    locale,
    value,
    testId = 'payer-email-plus-warning'
}: PayerEmailPlusWarningProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    if (!payerEmailHasPlus({ value })) return null;
    return (
        <p
            className={styles.warning}
            role="note"
            data-testid={testId}
        >
            {t('billing.checkout.signup.payerEmail.plusWarning')}
        </p>
    );
}
