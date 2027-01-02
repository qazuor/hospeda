/**
 * @file PublishAgreementResponse.client.tsx
 * @description The response panel of an unanswered agreement proposal, opened from a Publish
 * button the proposal stopped (HOS-4560, AC-19.4). It reads the offer itself: a publish surface
 * only knows the server's refusal.
 */

import { type JSX, useEffect, useState } from 'react';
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

/** The offer this viewer can answer, if the read holds one. */
function answerableOffer(entries: readonly AgreedPlanEntry[]): AgreedPlanEntry | undefined {
    return entries.find(
        (entry) =>
            entry.status === 'OFFERED' &&
            entry.canRespond &&
            (entry.version.paymentMethod === 'MANUAL' || entry.responseState !== 'EXPIRED')
    );
}

/**
 * Loads the customer's offer and shows its three ways out. When it cannot (failed read, or a
 * viewer who may not answer), it says what is pending and links to My account.
 *
 * @param input - See {@link PublishAgreementResponseProps}.
 */
export function PublishAgreementResponse({
    locale,
    onContinued
}: PublishAgreementResponseProps): JSX.Element {
    const t = createT(locale);
    const { data: session, isPending } = useSession();
    const [entries, setEntries] = useState<readonly AgreedPlanEntry[] | null>(null);
    useEffect(() => {
        let alive = true;
        void agreementsApi
            .mine()
            .then((result) => {
                if (alive) setEntries(result.ok ? result.data.agreements : []);
            })
            .catch(() => {
                if (alive) setEntries([]);
            });
        return () => {
            alive = false;
        };
    }, []);
    if (entries === null || isPending)
        return <p role="status">{t('billing.agreements.link.loading')}</p>;
    const entry = answerableOffer(entries);
    if (!entry)
        return (
            <p role="alert">
                {t('common.apiError.AGREEMENT_RESPONSE_REQUIRED')}{' '}
                <a href={buildUrl({ locale, path: 'mi-cuenta/suscripcion' })}>
                    {t('account.claim.done.toAccount')}
                </a>
            </p>
        );
    return (
        <AgreementResponsePanel
            key={entry.version.versionId}
            entry={entry}
            locale={locale}
            accountEmail={session?.user.email ?? ''}
            onContinued={onContinued}
        />
    );
}
