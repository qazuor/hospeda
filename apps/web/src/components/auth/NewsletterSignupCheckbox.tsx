import { Checkbox } from '@/components/account/ui/Checkbox';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './NewsletterSignupCheckbox.module.css';

/**
 * Shared newsletter choice for account-creating forms.
 *
 * Renders the account kit checkbox (token-painted, 44px label target). The
 * privacy policy link is NOT repeated here: the legal sentence under the form
 * already carries it (HOS-2977).
 */
export function NewsletterSignupCheckbox({
    locale,
    checked,
    onChange,
    disabled
}: {
    readonly locale: SupportedLocale;
    readonly checked: boolean;
    readonly onChange: (checked: boolean) => void;
    readonly disabled?: boolean;
}) {
    const { t } = createTranslations(locale);
    return (
        <Checkbox
            className={styles.choice}
            name="newsletterOptIn"
            checked={checked}
            disabled={disabled}
            onChange={(event) => onChange(event.currentTarget.checked)}
            label={t('auth.signUp.newsletterOptIn')}
        />
    );
}
