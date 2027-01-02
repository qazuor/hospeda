/**
 * @file PublishAgreementResponse.client.tsx
 * @description The response panel of an unanswered agreement proposal, opened from a Publish
 * button the proposal stopped (HOS-4560, AC-19.4). It reads the offer itself: a publish surface
 * only knows the server's refusal. The surface's own way back sits around it, so no state here is
 * a dead end: an offer that is over is explained and publishing can be tried again.
 */

import { type JSX, useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { agreementsApi } from '@/lib/api/endpoints-protected-agreements';
import { useSession } from '@/lib/auth-client';
import type { AgreedPlanEntry } from '@/lib/billing/agreed-plan-view';
import { createT, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import { AgreementResponsePanel } from './AgreementResponsePanel.client';

/** Props for {@link PublishAgreementResponse}. */
export interface PublishAgreementResponseProps {
    readonly locale: SupportedLocale;
    /** Called once the customer confirmed going on without the agreement. Publishes nothing. */
    readonly onContinued: () => void;
}

/** A card offer past its window; a manual one stays answerable. */
function isOver(entry: AgreedPlanEntry): boolean {
    return entry.version.paymentMethod !== 'MANUAL' && entry.responseState === 'EXPIRED';
}

/**
 * Loads the customer's offer and shows its three ways out. A failed read can be retried, an
 * offer that is over is explained, and a viewer who may not answer is sent to My account.
 *
 * @param input - See {@link PublishAgreementResponseProps}.
 */
export function PublishAgreementResponse({
    locale,
    onContinued
}: PublishAgreementResponseProps): JSX.Element {
    const t = createT(locale);
    const { data: session, isPending } = useSession();
    const [read, setRead] = useState<readonly AgreedPlanEntry[] | 'loading' | 'failed'>('loading');
    const [goneKey, setGoneKey] = useState<string | null>(null);
    const load = useCallback(async () => {
        setRead('loading');
        try {
            const result = await agreementsApi.mine();
            setRead(result.ok ? result.data.agreements : 'failed');
        } catch {
            setRead('failed');
        }
    }, []);
    useEffect(() => {
        void load();
    }, [load]);
    if (goneKey) return <p role="alert">{t(goneKey)}</p>;
    if (read === 'loading' || isPending)
        return <p role="status">{t('billing.agreements.link.loading')}</p>;
    if (read === 'failed')
        return (
            <>
                <p role="alert">{t('billing.agreements.link.readFailed')}</p>
                <Button onClick={() => void load()}>{t('common.retry')}</Button>
            </>
        );
    const offered = read.filter((entry) => entry.status === 'OFFERED');
    const entry = offered.find((candidate) => candidate.canRespond && !isOver(candidate));
    if (!entry) {
        if (offered.length === 0)
            return (
                <p role="alert">{t('billing.agreements.errors.AGREEMENT_VERSION_NOT_OFFERED')}</p>
            );
        if (offered.every(isOver))
            return <p role="alert">{t('billing.agreements.card.OFFER_EXPIRED')}</p>;
        return (
            <p role="alert">
                {t('common.apiError.AGREEMENT_RESPONSE_REQUIRED')}{' '}
                <a href={buildUrl({ locale, path: 'mi-cuenta/suscripcion' })}>
                    {t('account.claim.done.toAccount')}
                </a>
            </p>
        );
    }
    return (
        <>
            {entry.version.paymentMethod === 'MANUAL' && entry.responseState === 'EXPIRED' && (
                <p role="status">{t('billing.agreements.card.MANUAL_OFFER_EXPIRED')}</p>
            )}
            <AgreementResponsePanel
                key={entry.version.versionId}
                entry={entry}
                locale={locale}
                accountEmail={session?.user.email ?? ''}
                onContinued={onContinued}
                onOfferGone={({ messageKey }) => setGoneKey(messageKey)}
            />
        </>
    );
}
