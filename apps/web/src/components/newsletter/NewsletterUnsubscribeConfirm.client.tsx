/**
 * @file NewsletterUnsubscribeConfirm.client.tsx
 * @description Island on `/{locale}/newsletter/unsubscribe` (HOS-2617).
 *
 * The unsubscribe happens only when the person clicks the button, never on
 * page load: mail scanners prefetch links, so a GET must not change anything.
 * The click POSTs the token to `/api/v1/public/newsletter/unsubscribe`, then
 * navigates to `desuscripto` on success or to `error` with the reason the API
 * reported (`token_expired` or `invalid_token`).
 */

import { useEffect, useId, useState } from 'react';
import { getApiUrl } from '@/lib/env';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import {
    clearNewsletterConfirmationToken,
    readNewsletterConfirmationToken,
    UNSUBSCRIBE_TOKEN_KEY
} from '@/lib/newsletter-confirmation-token';
import styles from './NewsletterUnsubscribeConfirm.module.css';

type Status = 'idle' | 'submitting' | 'error';

export interface NewsletterUnsubscribeConfirmProps {
    /** HMAC unsubscribe token from the mail link. May be empty on a broken link. */
    readonly token: string;
    readonly locale: SupportedLocale;
    /** What the button confirms. Shown only with a token: a broken link asks nothing. */
    readonly description?: string;
}

/**
 * Maps an API error body to the `reason` query the error page understands.
 */
function toErrorReason(body: unknown): 'token_expired' | 'invalid_token' {
    const reason = (body as { error?: { reason?: unknown } } | null)?.error?.reason;
    return reason === 'NEWSLETTER_TOKEN_EXPIRED' ? 'token_expired' : 'invalid_token';
}

/** Confirm a global unsubscribe only after the user clicks. */
export function NewsletterUnsubscribeConfirm({
    token,
    locale,
    description
}: NewsletterUnsubscribeConfirmProps) {
    const { t } = createTranslations(locale);
    const liveRegionId = useId();
    const [status, setStatus] = useState<Status>('idle');
    const [storedToken, setStoredToken] = useState<string>();
    const credential = token || storedToken;

    useEffect(() => {
        if (!token)
            setStoredToken(readNewsletterConfirmationToken({ storageKey: UNSUBSCRIBE_TOKEN_KEY }));
    }, [token]);

    const goTo = (page: 'desuscripto' | 'error', reason?: string): void => {
        const query = reason ? `?reason=${reason}` : '';
        window.location.assign(`/${locale}/newsletter/${page}/${query}`);
    };

    const handleClick = async (): Promise<void> => {
        if (status === 'submitting' || !credential) return;
        setStatus('submitting');

        try {
            const response = await fetch(
                `${getApiUrl().replace(/\/$/, '')}/api/v1/public/newsletter/unsubscribe`,
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ token: credential })
                }
            );

            if (response.ok) {
                clearNewsletterConfirmationToken({
                    storageKey: UNSUBSCRIBE_TOKEN_KEY,
                    token: credential
                });
                goTo('desuscripto');
                return;
            }

            if (response.status === 401 || response.status === 404 || response.status === 400) {
                const body: unknown = await response.json().catch(() => null);
                goTo('error', toErrorReason(body));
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
            {credential && (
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
                        ? t('newsletter.unsubscribeConfirm.confirming')
                        : t('newsletter.unsubscribeConfirm.confirmButton')}
                </button>
            )}
            {credential === '' && <p role="alert">{t('newsletter.errorPage.invalidTokenTitle')}</p>}
            <p
                id={liveRegionId}
                className={styles.liveRegion}
                aria-live="polite"
                aria-atomic="true"
            >
                {status === 'error' && t('newsletter.unsubscribeConfirm.networkError')}
            </p>
        </div>
    );
}
