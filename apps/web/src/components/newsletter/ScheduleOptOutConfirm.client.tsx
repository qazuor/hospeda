import { useEffect, useState } from 'react';
import { confirmScheduleOptOut } from '@/lib/api/newsletter-schedule-optouts';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    clearNewsletterConfirmationToken,
    readNewsletterConfirmationToken,
    SCHEDULE_OPTOUT_TOKEN_KEY
} from '@/lib/newsletter-confirmation-token';
import styles from './ScheduleOptOutConfirm.module.css';

/** Confirm only on explicit user action; rendering never submits the token. */
export function ScheduleOptOutConfirm({
    token,
    locale
}: {
    readonly token: string;
    readonly locale: SupportedLocale;
}) {
    const { t } = createTranslations(locale);
    const [status, setStatus] = useState<'idle' | 'saving' | 'invalid' | 'error'>('idle');
    const [storedToken, setStoredToken] = useState<string>();
    const [name, setName] = useState<string>();
    const credential = token || storedToken;
    const invalid = status === 'invalid' || credential === '';

    useEffect(() => {
        if (!token)
            setStoredToken(
                readNewsletterConfirmationToken({ storageKey: SCHEDULE_OPTOUT_TOKEN_KEY })
            );
    }, [token]);

    async function handleConfirm() {
        if (!credential || status === 'saving' || invalid || name !== undefined) return;
        setStatus('saving');
        try {
            const result = await confirmScheduleOptOut({ token: credential });
            if (!result.ok) {
                setStatus([400, 401, 404].includes(result.error.status) ? 'invalid' : 'error');
                return;
            }
            clearNewsletterConfirmationToken({
                storageKey: SCHEDULE_OPTOUT_TOKEN_KEY,
                token: credential
            });
            setName(result.data.publicName);
            setStatus('idle');
        } catch {
            setStatus('error');
        }
    }

    return (
        <div className={styles.wrapper}>
            {name === undefined ? (
                <>
                    {credential && !invalid && (
                        <button
                            type="button"
                            className={styles.button}
                            onClick={handleConfirm}
                            disabled={status === 'saving'}
                        >
                            {status === 'saving'
                                ? t('newsletter.scheduleOptOut.saving')
                                : t('newsletter.scheduleOptOut.confirm')}
                        </button>
                    )}
                    {invalid && <p role="alert">{t('newsletter.scheduleOptOut.invalid')}</p>}
                    {status === 'error' && (
                        <p role="alert">{t('newsletter.scheduleOptOut.error')}</p>
                    )}
                </>
            ) : (
                <>
                    <p role="status">
                        {t('newsletter.scheduleOptOut.confirmed', undefined, {
                            name: name || t('newsletter.scheduleOptOut.unnamed')
                        })}
                    </p>
                    <a
                        className={styles.profile}
                        href={`/${locale}/mi-cuenta/newsletter/#schedule-opt-outs`}
                    >
                        {t('newsletter.scheduleOptOut.profile')}
                    </a>
                </>
            )}
        </div>
    );
}
