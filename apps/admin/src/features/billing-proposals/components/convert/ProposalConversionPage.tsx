import { type CommercialProposalConversion, PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Button } from '@/components/ui/button';
import { AgreementWizardScreen } from '@/features/billing-agreements/components/wizard/AgreementWizardScreen';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { useProposalConversion } from '../../hooks/use-proposal-conversion';
import { getProposalErrorKey } from '../../lib/proposal-errors';
import { formatProposalNumber } from '../../lib/proposal-format';
import { proposalToAgreementDraft } from '../../lib/proposal-to-agreement';
import { ProposalPriceAge } from './ProposalPriceAge';
import { ProposalPrivatePlanStep } from './ProposalPrivatePlanStep';

/** The agreement wizard opened from an accepted proposal (HOS-3331). */
export function ProposalConversionPage({ id }: { readonly id: string }) {
    const { t } = useTranslations();
    return (
        <PermissionGate
            requireAll
            permissions={[
                PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE,
                PermissionEnum.BILLING_MANAGE_AGREEMENTS
            ]}
            fallback={<p role="alert">{t('admin-commercial-proposals.convert.forbidden')}</p>}
        >
            <ConversionLoader id={id} />
        </PermissionGate>
    );
}

interface Entry {
    readonly conversion: CommercialProposalConversion;
    readonly initialDraft: ReturnType<typeof proposalToAgreementDraft>;
    readonly customerName: string;
    readonly unavailable: boolean;
}

function ConversionLoader({ id }: { readonly id: string }) {
    const { t } = useTranslations();
    const { conversion, lookup } = useProposalConversion({ id });
    // Latched: once open, nothing read later may unmount or rewrite what staff loaded.
    const [entry, setEntry] = useState<Entry>();
    const data = conversion.data;
    const linked = data?.customer.linkedUserId;
    if (!entry && data && (linked || lookup.data)) {
        const match = lookup.data?.found ? lookup.data : null;
        const userId = linked ?? match?.userId;
        const email = data.customer.recipientEmail;
        setEntry({
            conversion: data,
            initialDraft: proposalToAgreementDraft({
                conversion: data,
                customer: userId ? { kind: 'EXISTING', userId } : { kind: 'NEW' }
            }),
            customerName: linked
                ? t('admin-commercial-proposals.convert.linkedAccount')
                : [match?.displayName, email].filter(Boolean).join(' · '),
            unavailable: match?.available === false
        });
    }
    const back = (
        <Link
            to={ADMIN_ROUTES.proposals.detail}
            params={{ id }}
            className="underline"
        >
            {t('admin-commercial-proposals.convert.back')}
        </Link>
    );
    if (!entry) {
        const failed = conversion.error ? conversion : lookup.error ? lookup : null;
        if (!failed) return <p role="status">{t('admin-commercial-proposals.convert.loading')}</p>;
        return (
            <div className="space-y-3">
                <p role="alert">{t(getProposalErrorKey({ error: failed.error }))}</p>
                <Button
                    type="button"
                    disabled={failed.isFetching}
                    onClick={() => void failed.refetch()}
                >
                    {t('admin-commercial-proposals.convert.retry')}
                </Button>
                {back}
            </div>
        );
    }
    return (
        <div className="space-y-6">
            <header className="space-y-2">
                {back}
                <h2 className="font-semibold text-xl">
                    {formatProposalNumber({ number: entry.conversion.number })}
                </h2>
                <ProposalPriceAge
                    acceptedAt={entry.conversion.acceptedAt}
                    issuedAt={entry.conversion.issuedAt}
                    priceAgeDays={entry.conversion.priceAgeDays}
                />
                {entry.unavailable && (
                    <p role="alert">
                        {t('admin-commercial-proposals.convert.customerUnavailable')}
                    </p>
                )}
                {entry.conversion.problems.some(({ path }) => path === 'amountMinor') && (
                    <p role="alert">
                        {t('admin-commercial-proposals.convert.problems.AMOUNT_OUT_OF_BOUNDS')}
                    </p>
                )}
            </header>
            <AgreementWizardScreen
                initialDraft={entry.initialDraft}
                initialCustomerName={entry.customerName}
                renderLineExtra={({ line, tradeName, blocked, select }) => {
                    const quoted = entry.conversion.lines.find(
                        (row) => row.vertical === line.vertical
                    );
                    return quoted ? (
                        <ProposalPrivatePlanStep
                            line={quoted}
                            conversion={entry.conversion}
                            tradeName={tradeName}
                            selected={line.planVersionId}
                            blocked={blocked}
                            onSelect={select}
                        />
                    ) : null;
                }}
            />
        </div>
    );
}
