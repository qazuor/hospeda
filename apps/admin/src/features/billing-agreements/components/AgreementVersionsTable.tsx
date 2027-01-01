import type { AdminAgreementVersion } from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';
import { formatAgreementAmount, formatAgreementDay } from '../lib/agreement-format';

const columns = [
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

/** Recovered from 25f9cd06c7: every immutable version, newest first. */
export function AgreementVersionsTable({
    versions
}: {
    readonly versions: readonly AdminAgreementVersion[];
}) {
    const { t, locale } = useTranslations();
    return (
        <div className="overflow-x-auto">
            <table
                className="w-full text-left text-sm"
                aria-label={t('admin-billing.agreements.versions.title')}
            >
                <thead>
                    <tr>
                        {columns.map((column) => (
                            <th
                                scope="col"
                                className="p-2"
                                key={column}
                            >
                                {t(`admin-billing.agreements.versions.columns.${column}`)}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {[...versions]
                        .sort((a, b) => b.versionNumber - a.versionNumber)
                        .map((version) => (
                            <tr
                                key={version.versionId}
                                className="border-t"
                            >
                                <th
                                    scope="row"
                                    className="p-2"
                                >
                                    {version.versionNumber}
                                </th>
                                <td>
                                    {t(
                                        `admin-billing.agreements.versions.changeKind.${version.changeKind}`
                                    )}
                                </td>
                                <td>
                                    {t(`admin-billing.agreements.versionStatus.${version.status}`)}
                                </td>
                                <td>
                                    {t(
                                        `admin-billing.agreements.paymentMethod.${version.paymentMethod}`
                                    )}
                                </td>
                                <td>
                                    {formatAgreementAmount({ amountMinor: version.amountMinor })}
                                </td>
                                <td>
                                    {t(`admin-billing.subscriptionAdmin.cycles.${version.cycle}`)}
                                </td>
                                {[version.createdAt, version.activatedAt, version.closedAt].map(
                                    (date, index) => (
                                        <td key={columns[index + 6]}>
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
