/**
 * @file AccountClaimReject.client.tsx
 * @description «I did not ask for this» (HOS-354 §6.7): removes an account Hospeda created.
 * Opening the page removes nothing, because mail scanners open links.
 *
 * Hydration: `client:load`, it is the whole page.
 */

import { useMemo, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { GradientButton } from '@/components/ui/GradientButtonReact';
import { accountClaimApi } from '@/lib/api/endpoints-account-claim';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './AccountClaim.module.css';
import { ClaimMessage } from './ClaimMessage';
import { useClaimToken } from './use-claim-token';

/** Props of {@link AccountClaimReject}. */
export interface AccountClaimRejectProps {
    readonly locale: SupportedLocale;
}

/** Asks once and removes the account behind the link. */
export function AccountClaimReject({ locale }: AccountClaimRejectProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const token = useClaimToken();
    const [state, setState] = useState<'ask' | 'busy' | 'removed' | 'kept' | 'invalid' | 'error'>(
        'ask'
    );

    if (token === null || state === 'invalid') {
        return (
            <ClaimMessage
                tone="warning"
                title={t('account.claim.invalid.title')}
                text={t('account.claim.reject.invalid')}
            >
                <div className={styles.actions}>
                    <GradientButton
                        as="a"
                        href={buildUrl({ locale, path: 'contacto' })}
                        label={t('account.claim.contact')}
                        variant="primary"
                        shape="rounded"
                    />
                </div>
            </ClaimMessage>
        );
    }
    if (state === 'removed') {
        return (
            <ClaimMessage
                tone="success"
                title={t('account.claim.reject.doneTitle')}
                text={t('account.claim.reject.doneText')}
            />
        );
    }

    if (state === 'kept') {
        return (
            <ClaimMessage
                tone="success"
                title={t('account.claim.reject.keptTitle')}
                text={t('account.claim.reject.keptText')}
            />
        );
    }

    const remove = async (): Promise<void> => {
        if (!token || state === 'busy') return;
        setState('busy');
        const result = await accountClaimApi.reject({ token });
        if (result.ok) setState('removed');
        else setState(result.error.status === 404 ? 'invalid' : 'error');
    };

    return (
        <section
            className={styles.card}
            aria-labelledby="account-reject-heading"
        >
            <h1
                id="account-reject-heading"
                className={styles.heading}
            >
                {t('account.claim.reject.title')}
            </h1>
            <p className={styles.text}>{t('account.claim.reject.text')}</p>
            {state === 'error' && (
                <p
                    className={styles.error}
                    role="alert"
                >
                    {t('account.claim.failed.text')}
                </p>
            )}
            <div className={styles.actions}>
                <Button
                    variant="danger"
                    disabled={!token || state === 'busy'}
                    onClick={() => void remove()}
                >
                    {t('account.claim.reject.action')}
                </Button>
                <Button
                    variant="secondary"
                    disabled={state === 'busy'}
                    onClick={() => setState('kept')}
                >
                    {t('account.claim.reject.keep')}
                </Button>
            </div>
        </section>
    );
}
