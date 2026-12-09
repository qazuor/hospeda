import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './NewsletterSignupCheckbox.module.css';

/** Shared newsletter choice for account-creating forms. */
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
        <div className={styles.choice}>
            <label>
                <input
                    name="newsletterOptIn"
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={(event) => onChange(event.currentTarget.checked)}
                />{' '}
                {t('auth.signUp.newsletterOptIn')}
            </label>
            <a href={buildUrl({ locale, path: 'legal/privacidad' })}>
                {t('auth.signUp.legalPrivacy')}
            </a>
        </div>
    );
}
