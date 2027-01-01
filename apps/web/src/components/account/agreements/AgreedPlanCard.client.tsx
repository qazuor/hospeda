import { useEffect, useState } from 'react';
import { agreementsApi } from '@/lib/api/endpoints-protected-agreements';
import { type AgreedPlanEntry, resolveAgreedPlanView } from '@/lib/billing/agreed-plan-view';
import { scheduleSubscriptionRefresh } from '@/lib/billing/refresh-subscription-card';
import { createT, type SupportedLocale } from '@/lib/i18n';
import { Button, Section } from '../ui';
import { AgreedPlanSummary } from './AgreedPlanSummary';
import { AgreementCancel } from './AgreementCancel.client';
import { AgreementManualPayment } from './AgreementManualPayment';
import { AgreementResponsePanel } from './AgreementResponsePanel.client';
import { AgreementWelcome } from './AgreementWelcome.client';

/** SSR-seeded account cards. An unknown read offers a quiet retry, never claims an agreement exists. */
export function AgreedPlanCard({
    initialEntries,
    locale,
    accountEmail,
    readOnly = false
}: {
    readonly initialEntries: readonly AgreedPlanEntry[] | null;
    readonly locale: SupportedLocale;
    readonly accountEmail: string;
    readonly readOnly?: boolean;
}) {
    const t = createT(locale);
    const [entries, setEntries] = useState(initialEntries);
    const [loading, setLoading] = useState(false);
    useEffect(() => {
        const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) scheduleSubscriptionRefresh({ delayMs: 0 });
        };
        window.addEventListener('pageshow', onPageShow);
        return () => window.removeEventListener('pageshow', onPageShow);
    }, []);
    async function retry() {
        if (loading) return;
        setLoading(true);
        try {
            const result = await agreementsApi.mine();
            if (result.ok) {
                setEntries(result.data.agreements);
                // Refresh the SSR tabs, empty state and trial summary together with the cards,
                // also with no agreement: the unread render left the empty state out.
                scheduleSubscriptionRefresh({ delayMs: 0 });
            }
        } catch {
            // Keep the neutral retry: failure is not evidence that this account has an agreement.
        } finally {
            setLoading(false);
        }
    }
    if (entries === null)
        return (
            <Button
                variant="ghost"
                disabled={loading}
                onClick={() => void retry()}
            >
                {t(
                    loading
                        ? 'billing.agreements.link.loading'
                        : 'billing.agreements.summary.retryRead'
                )}
            </Button>
        );
    if (entries.length === 0) return null;
    return (
        <Section
            title={t('billing.agreements.summary.title')}
            helpId="section:suscripcion.plan-acordado"
        >
            {entries.map((entry) => (
                <AgreedPlanSummary
                    key={entry.agreementId}
                    entry={entry}
                    locale={locale}
                >
                    {entry.version.paymentMethod === 'MANUAL' &&
                        (entry.status !== 'OFFERED' ||
                            // Nobody can press accept here, so the instructions show by themselves.
                            (readOnly &&
                                resolveAgreedPlanView(entry) === 'MANUAL_PAYMENT_DUE')) && (
                            <AgreementManualPayment
                                installment={entry.openInstallment}
                                howToPay={entry.howToPay}
                                locale={locale}
                                suspended={entry.payer?.status === 'SUSPENDED'}
                            />
                        )}
                    {!readOnly &&
                        entry.status === 'OFFERED' &&
                        // The summary already says the offer is closing.
                        entry.responseState !== 'CLOSING' && (
                            <AgreementResponsePanel
                                key={entry.version.versionId}
                                entry={entry}
                                locale={locale}
                                accountEmail={accountEmail}
                            />
                        )}
                    <AgreementWelcome
                        entry={entry}
                        locale={locale}
                        readOnly={readOnly}
                    />
                    <AgreementCancel
                        entry={entry}
                        locale={locale}
                        readOnly={readOnly}
                    />
                </AgreedPlanSummary>
            ))}
        </Section>
    );
}
