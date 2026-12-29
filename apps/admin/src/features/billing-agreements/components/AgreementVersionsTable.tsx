import type { AdminAgreementVersion } from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';
import { formatAgreementAmount, formatAgreementDay } from '../lib/agreement-format';
import { AgreementVersionStatusBadge } from './AgreementStatusBadges';

const COLUMNS = [
    'version',
    'changeKind',
    'status',
    'paymentMethod',
    'amount',
    'cycle',
    'createdAt',
    'activatedAt',
    'closedAt'
] as const;

/** Every version of an agreement, newest first. */
export function AgreementVersionsTable({
    versions
}: {
    readonly versions: readonly AdminAgreementVersion[];
}) {
    const { t, locale } = useTranslations();
    const newestFirst = [...versions].sort((a, b) => b.versionNumber - a.versionNumber);
    return (
        <div className="overflow-x-auto">
            <table
                className="w-full min-w-max text-left text-sm"
                aria-label={t('admin-billing.agreements.versions.title')}
            >
                <thead>
                    <tr>
                        {COLUMNS.map((column) => (
                            <th
                                key={column}
                                scope="col"
                                className="px-3 py-2 font-medium"
                            >
                                {t(`admin-billing.agreements.versions.columns.${column}`)}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {newestFirst.map((version) => (
                        <tr
                            key={version.versionId}
                            className="border-t"
                        >
                            <th
                                scope="row"
                                className="px-3 py-2 font-medium"
                            >
                                {version.versionNumber}
                            </th>
                            <td className="px-3 py-2">
                                {t(
                                    `admin-billing.agreements.versions.changeKind.${version.changeKind}`
                                )}
                            </td>
                            <td className="px-3 py-2">
                                <AgreementVersionStatusBadge status={version.status} />
                            </td>
                            <td className="px-3 py-2">
                                {t(
                                    `admin-billing.agreements.paymentMethod.${version.paymentMethod}`
                                )}
                            </td>
                            <td className="px-3 py-2">
                                {formatAgreementAmount({ amountMinor: version.amountMinor })}
                            </td>
                            <td className="px-3 py-2">
                                {t(`admin-billing.subscriptionAdmin.cycles.${version.cycle}`)}
                            </td>
                            {[version.createdAt, version.activatedAt, version.closedAt].map(
                                (date, index) => (
                                    <td
                                        key={COLUMNS[6 + index]}
                                        className="px-3 py-2"
                                    >
                                        {formatAgreementDay({ date, locale })}
                                    </td>
                                )
                            )}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
