/**
 * @file ContactMessageAddition.tsx
 * @description What the contact form adds to the end of the visitor's own message (HOS-55).
 */

import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ContactHost.module.css';

/** Separates the visitor's text from what is added to it. */
const SEPARATOR = '\n\n';

/**
 * Joins what the visitor wrote and the addition they see under it.
 *
 * @param input.message - The visitor's text.
 * @param input.addition - What is added, when there is something.
 */
export function joinMessageAddition({
    message,
    addition
}: {
    readonly message: string;
    readonly addition: string | null | undefined;
}): string {
    return addition ? `${message.trim()}${SEPARATOR}${addition}` : message;
}

/** Props of {@link ContactMessageAddition}. */
export interface ContactMessageAdditionProps {
    readonly id: string;
    /** Exactly what is added, or `null` while nothing is: the region stays, to announce it. */
    readonly addition: string | null;
    /** Length the message cannot pass, when it does with the addition. */
    readonly exceededLimit?: number;
    readonly locale: SupportedLocale;
}

/**
 * Shows the addition before it is sent, and whether the message still fits with it.
 *
 * @param props - See {@link ContactMessageAdditionProps}.
 */
export function ContactMessageAddition({
    id,
    addition,
    exceededLimit,
    locale
}: ContactMessageAdditionProps) {
    const { t } = createTranslations(locale);
    return (
        <div
            id={id}
            role="status"
        >
            {addition && (
                <p className={styles.messageAddition}>
                    {t('accommodations.units.consult.addition', undefined, { text: addition })}
                </p>
            )}
            {addition && exceededLimit !== undefined && (
                <p className={styles.fieldError}>
                    {t('accommodations.units.consult.additionTooLong', undefined, {
                        max: exceededLimit
                    })}
                </p>
            )}
        </div>
    );
}
