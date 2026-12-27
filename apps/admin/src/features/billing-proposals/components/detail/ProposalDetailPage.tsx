import {
    type CommercialProposalDetail,
    type CommercialProposalVersion,
    PermissionEnum
} from '@repo/schemas';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { DetailErrorState } from '@/components/shared/DetailErrorState';
import { useTranslations } from '@/hooks/use-translations';
import { formatCalendarShortDate } from '@/lib/format-helpers';
import { useProposalDetail } from '../../hooks';
import { formatProposalInstant, formatProposalNumber } from '../../lib/proposal-format';
import { ProposalStatusBadge } from '../ProposalStatusBadge';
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
    if (query.isPending)
        return <p role="status">{t('admin-commercial-proposals.detail.loading')}</p>;
    if (!query.data)
        return (
            <DetailErrorState
                error={query.error}
                onRetry={() => void query.refetch()}
            />
        );
    return <ProposalContent proposal={query.data} />;
}

function ProposalContent({ proposal }: { readonly proposal: CommercialProposalDetail }) {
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
                canDownload={!isErased}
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
    const validUntil = formatCalendarShortDate({ date: lastIssued?.validUntil, locale });
    let validityText = t('admin-commercial-proposals.detail.neverIssued');
    if (lastIssued)
        validityText =
            current?.status === 'DRAFT'
                ? t('admin-commercial-proposals.detail.issuedBesideDraft', {
                      version: lastIssued.versionNumber,
                      date: validUntil
                  })
                : t('admin-commercial-proposals.detail.validUntil', { date: validUntil });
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
