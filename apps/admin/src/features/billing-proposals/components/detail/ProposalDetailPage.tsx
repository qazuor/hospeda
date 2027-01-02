import {
    type CommercialProposalDetail,
    type CommercialProposalVersion,
    PermissionEnum
} from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { DetailErrorState } from '@/components/shared/DetailErrorState';
import { StaleDataNotice } from '@/components/table/DataTableBody';
import { useTranslations } from '@/hooks/use-translations';
import { formatCalendarShortDate } from '@/lib/format-helpers';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { useProposalDetail } from '../../hooks';
import { isProposalGone } from '../../lib/proposal-errors';
import { formatProposalInstant, formatProposalNumber } from '../../lib/proposal-format';
import { ProposalStatusBadge } from '../ProposalStatusBadge';
import { ProposalSendControl } from '../send/ProposalSendControl';
import { ProposalAnswerPanel } from './ProposalAnswerPanel';
import { ProposalPdfButton } from './ProposalPdfButton';
import { ProposalSummary } from './ProposalSummary';
import { ProposalVersionHistory } from './ProposalVersionHistory';

/** A proposal with its current version and the history of the previous ones. Read only. */
export function ProposalDetailPage({ id }: { readonly id: string }) {
    const { t } = useTranslations();
    return (
        <PermissionGate
            permissions={[PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]}
            fallback={<p role="alert">{t('admin-commercial-proposals.common.forbidden')}</p>}
        >
            <ProposalLoader id={id} />
        </PermissionGate>
    );
}

function ProposalLoader({ id }: { readonly id: string }) {
    const { t } = useTranslations();
    const query = useProposalDetail({ id });
    const [goneData, setGoneData] = useState<CommercialProposalDetail>();
    if (query.isPending)
        return <p role="status">{t('admin-commercial-proposals.detail.loading')}</p>;
    const retry = () => void query.refetch();
    // What was loaded before must not stay in sight once the proposal is gone.
    if (
        (goneData && query.data === goneData) ||
        !query.data ||
        isProposalGone({ error: query.error })
    )
        return (
            <DetailErrorState
                error={query.error}
                onRetry={retry}
            />
        );
    return (
        <div className="space-y-6">
            {query.isError && <StaleDataNotice onRetry={retry} />}
            <ProposalContent
                proposal={query.data}
                onGone={() => setGoneData(query.data)}
            />
        </div>
    );
}

function ProposalContent({
    proposal,
    onGone
}: {
    readonly proposal: CommercialProposalDetail;
    readonly onGone: () => void;
}) {
    const { t } = useTranslations();
    const versions = [...proposal.versions].sort((a, b) => b.versionNumber - a.versionNumber);
    const current = versions[0];
    const lastIssued = versions.find(({ status }) => status === 'ISSUED');
    const isErased = proposal.erasedAt !== null;
    return (
        <div className="space-y-6">
            <ProposalHeader
                proposal={proposal}
                current={current}
                lastIssued={lastIssued}
            />
            {proposal.agreementId && (
                <PermissionGate permissions={[PermissionEnum.BILLING_MANAGE_AGREEMENTS]}>
                    <Link
                        to={ADMIN_ROUTES.agreements.detail}
                        params={{ agreementId: proposal.agreementId }}
                        className="underline"
                    >
                        {t('admin-commercial-proposals.convert.viewAgreement')}
                    </Link>
                </PermissionGate>
            )}
            <ProposalAnswerPanel
                proposal={proposal}
                onGone={onGone}
            />
            <ProposalSendControl
                proposal={proposal}
                onGone={onGone}
            />
            {current && (
                <ProposalSummary
                    version={current}
                    download={
                        !isErased && current.status === 'ISSUED' ? (
                            <ProposalPdfButton
                                id={proposal.id}
                                number={proposal.number}
                                versionNumber={current.versionNumber}
                            />
                        ) : undefined
                    }
                />
            )}
            <ProposalVersionHistory
                id={proposal.id}
                number={proposal.number}
                versions={versions}
                isErased={isErased}
            />
        </div>
    );
}

/** Number, recipient, status, validity and the customer's answer. */
function ProposalHeader({
    proposal,
    current,
    lastIssued
}: {
    readonly proposal: CommercialProposalDetail;
    readonly current: CommercialProposalVersion | undefined;
    readonly lastIssued: CommercialProposalVersion | undefined;
}) {
    const { t, locale } = useTranslations();
    const isErased = proposal.erasedAt !== null;
    let validityText = t(
        isErased
            ? 'admin-commercial-proposals.detail.erasedNeverIssued'
            : 'admin-commercial-proposals.detail.neverIssued'
    );
    if (lastIssued) {
        const issued = {
            version: lastIssued.versionNumber,
            date: formatCalendarShortDate({ date: lastIssued.validUntil, locale })
        };
        // Nothing of an erased proposal can be issued or accepted any more.
        if (isErased) validityText = t('admin-commercial-proposals.detail.erasedIssued', issued);
        else if (current?.status === 'DRAFT')
            validityText = t('admin-commercial-proposals.detail.issuedBesideDraft', issued);
        else validityText = t('admin-commercial-proposals.detail.validUntil', issued);
    }
    return (
        <header className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-semibold text-xl">
                    {formatProposalNumber({ number: proposal.number })}
                </h2>
                <ProposalStatusBadge status={proposal.status} />
                {proposal.showsOutcome && <ProposalStatusBadge status={proposal.showsOutcome} />}
            </div>
            {proposal.erasedAt ? (
                <p
                    role="note"
                    className="rounded-md border bg-muted p-3"
                >
                    {t('admin-commercial-proposals.detail.erased', {
                        date: formatProposalInstant({ date: proposal.erasedAt, locale })
                    })}
                </p>
            ) : (
                current && (
                    <p>
                        {[current.recipientName, current.recipientCompany, current.recipientEmail]
                            .filter(Boolean)
                            .join(' · ')}
                    </p>
                )
            )}
            <p className="text-sm">{validityText}</p>
            {proposal.outcome && (
                <p className="text-sm">
                    {t(`admin-commercial-proposals.detail.outcome.${proposal.outcome}`, {
                        version: proposal.outcomeVersionNumber ?? '—',
                        date: formatProposalInstant({ date: proposal.outcomeAt, locale }),
                        author: proposal.outcomeByName ?? '—'
                    })}
                </p>
            )}
            {proposal.outcomeNote && (
                <p className="whitespace-pre-wrap text-sm">
                    {t('admin-commercial-proposals.detail.outcomeNote')}: {proposal.outcomeNote}
                </p>
            )}
        </header>
    );
}
