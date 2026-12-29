import type { CommercialProposalSend, CommercialProposalVersion } from '@repo/schemas';
import { Fragment } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { formatCalendarShortDate } from '@/lib/format-helpers';
import { formatProposalInstant, formatProposalTotal } from '../../lib/proposal-format';
import { ProposalPdfButton } from './ProposalPdfButton';

const COLUMNS = ['version', 'issuedAt', 'author', 'total', 'validUntil', 'pdf'] as const;

/** Every version of a proposal, newest first, each with its PDF and its emails. */
export function ProposalVersionHistory({
    id,
    number,
    versions,
    isErased
}: {
    readonly id: string;
    readonly number: number;
    readonly versions: readonly CommercialProposalVersion[];
    /** The files and the emails of an erased proposal are gone. */
    readonly isErased: boolean;
}) {
    const { t, locale } = useTranslations();
    return (
        <Card
            role="region"
            aria-labelledby="proposal-history-title"
        >
            <CardHeader>
                <CardTitle id="proposal-history-title">
                    {t('admin-commercial-proposals.detail.history')}
                </CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
                <table className="w-full min-w-max text-left text-sm">
                    <thead>
                        <tr>
                            {COLUMNS.map((column) => (
                                <th
                                    key={column}
                                    scope="col"
                                    className="px-3 py-2 font-medium"
                                >
                                    {t(`admin-commercial-proposals.detail.columns.${column}`)}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {versions.map((version) => (
                            <Fragment key={version.id}>
                                <tr className="border-t align-top">
                                    <th
                                        scope="row"
                                        className="px-3 py-2 font-medium"
                                    >
                                        {version.versionNumber}
                                    </th>
                                    <td className="px-3 py-2">
                                        {version.status === 'DRAFT'
                                            ? t('admin-commercial-proposals.status.DRAFT')
                                            : formatProposalInstant({
                                                  date: version.issuedAt,
                                                  locale
                                              })}
                                    </td>
                                    <td className="px-3 py-2">
                                        {version.issuedByName ?? version.createdByName ?? '—'}
                                    </td>
                                    <td className="px-3 py-2">
                                        {formatProposalTotal({ amountMinor: version.amountMinor })}
                                    </td>
                                    <td className="px-3 py-2">
                                        {formatCalendarShortDate({
                                            date: version.validUntil,
                                            locale
                                        })}
                                    </td>
                                    <td className="px-3 py-2">
                                        {!isErased && version.status === 'ISSUED' ? (
                                            <ProposalPdfButton
                                                id={id}
                                                number={number}
                                                versionNumber={version.versionNumber}
                                            />
                                        ) : (
                                            '—'
                                        )}
                                    </td>
                                </tr>
                                {version.status === 'ISSUED' && (
                                    <tr>
                                        <td
                                            colSpan={COLUMNS.length}
                                            className="px-3 pb-3 text-muted-foreground"
                                        >
                                            {/* A long subject wraps in the width of the other columns. */}
                                            <div className="w-0 min-w-full whitespace-normal [overflow-wrap:anywhere]">
                                                <SendList
                                                    sends={version.sends}
                                                    isErased={isErased}
                                                />
                                            </div>
                                        </td>
                                    </tr>
                                )}
                            </Fragment>
                        ))}
                    </tbody>
                </table>
            </CardContent>
        </Card>
    );
}

/** The emails of one version. An erased proposal keeps their status and date only. */
function SendList({
    sends,
    isErased
}: {
    readonly sends: readonly CommercialProposalSend[];
    readonly isErased: boolean;
}) {
    const { t, locale } = useTranslations();
    if (sends.length === 0)
        return (
            <p>
                {t(
                    isErased
                        ? 'admin-commercial-proposals.detail.erasedSends'
                        : 'admin-commercial-proposals.detail.noSends'
                )}
            </p>
        );
    return (
        <ul aria-label={t('admin-commercial-proposals.detail.sends')}>
            {sends.map((send) => (
                <li key={send.id}>
                    {[
                        t(`admin-commercial-proposals.sendStatus.${send.status}`),
                        formatProposalInstant({ date: send.createdAt, locale, withTime: true }),
                        send.to,
                        send.subject
                    ]
                        .filter(Boolean)
                        .join(' · ')}
                </li>
            ))}
        </ul>
    );
}
