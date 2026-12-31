/**
 * @file VenueNoticeRearmConfirm.client.tsx
 * @description Island on `/{locale}/avisos/reactivar` (HOS-2267 OQ-6).
 *
 * «Avisame para la próxima fecha» happens only when the person clicks the button, never on page
 * load: mail scanners prefetch links, so a GET must not change anything (HOS-2617 pattern). The
 * click POSTs the token to `/api/v1/public/venue-notifications/rearm` and the outcome is shown in
 * place: done (with the date), link expired, link invalid or event no longer available.
 */

import { useEffect, useId, useState } from 'react';
import { getApiUrl } from '@/lib/env';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    clearNewsletterConfirmationToken,
    readNewsletterConfirmationToken
} from '@/lib/newsletter-confirmation-token';
import styles from './VenueNoticeUnsubscribeConfirm.module.css';

/** Tab-local credential key so a reload of the scrubbed URL keeps the token. */
export const VENUE_NOTICE_REARM_TOKEN_KEY = 'venue-notice:pending-rearm';

type Status =
    | { readonly kind: 'idle' }
    | { readonly kind: 'submitting' }
    | { readonly kind: 'error' }
    | { readonly kind: 'done'; readonly remindForDate: string }
    | { readonly kind: 'invalid' | 'expired' | 'unavailable' };

export interface VenueNoticeRearmConfirmProps {
    /** Signed re-arm token from the mail link. May be empty on a broken link. */
    readonly token: string;
    readonly locale: SupportedLocale;
}

/** `2027-01-01` as a long day in the page locale (the date is a calendar day, no zone moves it). */
function formatDay({ day, locale }: { readonly day: string; readonly locale: SupportedLocale }) {
    const [year = 0, month = 1, dayOfMonth = 1] = day.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, dayOfMonth, 12)).toLocaleDateString(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC'
    });
}

/** Re-arm the reminder of a venue event only after the user clicks. */
export function VenueNoticeRearmConfirm({ token, locale }: VenueNoticeRearmConfirmProps) {
    const { t } = createTranslations(locale);
    const liveRegionId = useId();
    const [status, setStatus] = useState<Status>({ kind: 'idle' });
    const [storedToken, setStoredToken] = useState<string>();
    const credential = token || storedToken;

    useEffect(() => {
        if (!token) {
            setStoredToken(
                readNewsletterConfirmationToken({ storageKey: VENUE_NOTICE_REARM_TOKEN_KEY })
            );
        }
    }, [token]);

    const handleClick = async (): Promise<void> => {
        if (status.kind === 'submitting' || !credential) return;
        setStatus({ kind: 'submitting' });
        try {
            const response = await fetch(
                `${getApiUrl().replace(/\/$/, '')}/api/v1/public/venue-notifications/rearm`,
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ token: credential })
                }
            );
            if (response.ok) {
                const body = (await response.json()) as {
                    data?: { remindForDate?: string };
                };
                clearNewsletterConfirmationToken({
                    storageKey: VENUE_NOTICE_REARM_TOKEN_KEY,
                    token: credential
                });
                setStatus({ kind: 'done', remindForDate: body.data?.remindForDate ?? '' });
                return;
            }
            if (response.status === 410) return setStatus({ kind: 'expired' });
            if (response.status === 404) return setStatus({ kind: 'unavailable' });
            if (response.status === 400 || response.status === 401) {
                return setStatus({ kind: 'invalid' });
            }
            setStatus({ kind: 'error' });
        } catch {
            setStatus({ kind: 'error' });
        }
    };

    if (status.kind === 'done') {
        return (
            <div
                className={styles.wrapper}
                role="status"
            >
                <p>
                    <strong>{t('venue.noticeRearm.doneTitle')}</strong>
                </p>
                {status.remindForDate ? (
                    <p>
                        {t('venue.noticeRearm.doneDescription', undefined, {
                            date: formatDay({ day: status.remindForDate, locale })
                        })}
                    </p>
                ) : null}
            </div>
        );
    }
    if (status.kind === 'invalid' || status.kind === 'expired' || status.kind === 'unavailable') {
        return (
            <div
                className={styles.wrapper}
                role="alert"
            >
                <p>
                    <strong>{t(`venue.noticeRearm.${status.kind}Title`)}</strong>
                </p>
                <p>{t(`venue.noticeRearm.${status.kind}Description`)}</p>
            </div>
        );
    }

    return (
        <div className={styles.wrapper}>
            {/* The question goes away with the outcome: every other state returns above. */}
            {credential !== '' && (
                <p className={styles.description}>{t('venue.noticeRearm.description')}</p>
            )}
            {credential ? (
                <button
                    type="button"
                    className={`${styles.button}${status.kind === 'submitting' ? ` ${styles.buttonBusy}` : ''}`}
                    onClick={() => {
                        void handleClick();
                    }}
                    disabled={status.kind === 'submitting'}
                    aria-describedby={liveRegionId}
                    aria-busy={status.kind === 'submitting'}
                >
                    {status.kind === 'submitting'
                        ? t('venue.noticeRearm.confirming')
                        : t('venue.noticeRearm.confirmButton')}
                </button>
            ) : (
                credential === '' && <p role="alert">{t('venue.noticeRearm.invalidTitle')}</p>
            )}
            <p
                id={liveRegionId}
                className={styles.liveRegion}
                aria-live="polite"
                aria-atomic="true"
            >
                {status.kind === 'error' && t('venue.noticeRearm.networkError')}
            </p>
        </div>
    );
}
