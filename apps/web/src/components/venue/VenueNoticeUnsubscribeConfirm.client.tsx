/**
 * @file VenueNoticeUnsubscribeConfirm.client.tsx
 * @description Island on `/{locale}/avisos/baja` (HOS-2267 6.5).
 *
 * The unsubscribe happens only when the person clicks the button, never on page
 * load: mail scanners prefetch links, so a GET must not change anything
 * (HOS-2617 pattern). The click POSTs the token to
 * `/api/v1/public/venue-notifications/unsubscribe`, then navigates to
 * `baja-confirmada` (with `?reason=invalid` when the API rejected the token).
 */

import { useEffect, useId, useState } from 'react';
import { getApiUrl } from '@/lib/env';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    clearNewsletterConfirmationToken,
    readNewsletterConfirmationToken
} from '@/lib/newsletter-confirmation-token';
import { buildVenueNoticeSubjectQuery } from '@/lib/venue-notice-subject';
import styles from './VenueNoticeUnsubscribeConfirm.module.css';

/** Tab-local credential key so a reload of the scrubbed URL keeps the token. */
export const VENUE_NOTICE_UNSUBSCRIBE_TOKEN_KEY = 'venue-notice:pending-unsubscribe';

type Status = 'idle' | 'submitting' | 'error';

export interface VenueNoticeUnsubscribeConfirmProps {
    /** HMAC unsubscribe token from the mail link. May be empty on a broken link. */
    readonly token: string;
    readonly locale: SupportedLocale;
    /** What the button confirms. Shown only with a token: a broken link asks nothing. */
    readonly description?: string;
}

/** Confirm the unsubscribe of a venue notice only after the user clicks. */
export function VenueNoticeUnsubscribeConfirm({
    token,
    locale,
    description
}: VenueNoticeUnsubscribeConfirmProps) {
    const { t } = createTranslations(locale);
    const liveRegionId = useId();
    const [status, setStatus] = useState<Status>('idle');
    const [storedToken, setStoredToken] = useState<string>();
    const credential = token || storedToken;

    useEffect(() => {
        if (!token) {
            setStoredToken(
                readNewsletterConfirmationToken({ storageKey: VENUE_NOTICE_UNSUBSCRIBE_TOKEN_KEY })
            );
        }
    }, [token]);

    const goToConfirmation = ({
        invalid,
        query: subjectQuery = ''
    }: {
        readonly invalid: boolean;
        readonly query?: string;
    }): void => {
        const query = invalid ? '?reason=invalid' : subjectQuery;
        window.location.assign(`/${locale}/avisos/baja-confirmada/${query}`);
    };

    const handleClick = async (): Promise<void> => {
        if (status === 'submitting' || !credential) return;
        setStatus('submitting');

        try {
            const response = await fetch(
                `${getApiUrl().replace(/\/$/, '')}/api/v1/public/venue-notifications/unsubscribe`,
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ token: credential })
                }
            );

            if (response.ok) {
                clearNewsletterConfirmationToken({
                    storageKey: VENUE_NOTICE_UNSUBSCRIBE_TOKEN_KEY,
                    token: credential
                });
                // HOS-3196: the answer names what was closed, so the next page can talk about it.
                const answer = (await response.json().catch(() => null)) as {
                    data?: { kind?: string };
                } | null;
                goToConfirmation({
                    invalid: false,
                    query: buildVenueNoticeSubjectQuery({ kind: answer?.data?.kind })
                });
                return;
            }

            if (response.status === 400 || response.status === 401 || response.status === 404) {
                goToConfirmation({ invalid: true });
                return;
            }

            setStatus('error');
        } catch {
            setStatus('error');
        }
    };

    return (
        <div className={styles.wrapper}>
            {credential && description && <p className={styles.description}>{description}</p>}
            {credential ? (
                <button
                    type="button"
                    className={`${styles.button}${status === 'submitting' ? ` ${styles.buttonBusy}` : ''}`}
                    onClick={() => {
                        void handleClick();
                    }}
                    disabled={status === 'submitting'}
                    aria-describedby={liveRegionId}
                    aria-busy={status === 'submitting'}
                >
                    {status === 'submitting'
                        ? t('venue.noticeUnsubscribe.confirming')
                        : t('venue.noticeUnsubscribe.confirmButton')}
                </button>
            ) : (
                credential === '' && <p role="alert">{t('venue.noticeUnsubscribe.invalidTitle')}</p>
            )}
            <p
                id={liveRegionId}
                className={styles.liveRegion}
                aria-live="polite"
                aria-atomic="true"
            >
                {status === 'error' && t('venue.noticeUnsubscribe.networkError')}
            </p>
        </div>
    );
}
