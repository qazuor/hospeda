import type { AdminAgreementDetailResponse } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { subscriptionStatusKey } from '../../lib/agreement-format';

/** Only the resolved payer's children supplied by the API, including Partner. */
export function AgreementChildrenTable({
    subscriptions
}: {
    readonly subscriptions: AdminAgreementDetailResponse['children'];
}) {
    const { t } = useTranslations();
    return (
        <section className="space-y-3">
            <h2 className="font-semibold">{t('admin-billing.agreements.detail.children')}</h2>
            {subscriptions.length === 0 ? (
                <p>{t('admin-billing.agreements.detail.noChildren')}</p>
            ) : (
                <div className="overflow-x-auto">
                    <table
                        className="w-full text-left text-sm"
                        aria-label={t('admin-billing.agreements.detail.children')}
                    >
                        <thead>
                            <tr>
                                <th scope="col">
                                    {t('admin-billing.agreements.list.columns.verticals')}
                                </th>
                                <th scope="col">
                                    {t('admin-billing.agreements.list.columns.status')}
                                </th>
                                <th scope="col">{t('admin-billing.agreements.detail.marks')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {subscriptions.map((child) => (
                                <tr
                                    key={child.subscriptionId}
                                    className="border-t"
                                >
                                    <th scope="row">
                                        <Link
                                            to={ADMIN_ROUTES.subscriptions.detail}
                                            params={{ subscriptionId: child.subscriptionId }}
                                            className="text-primary underline"
                                        >
                                            {t(
                                                `admin-billing.subscriptionAdmin.verticals.${child.vertical}`
                                            )}
                                        </Link>
                                    </th>
                                    <td>
                                        {t(subscriptionStatusKey({ status: child.status }))}
                                        {child.misaligned && (
                                            <p className="font-semibold">
                                                {t('admin-billing.agreements.detail.misaligned')}
                                            </p>
                                        )}
                                    </td>
                                    <td>
                                        {child.openMarkId
                                            ? t('admin-billing.agreements.detail.openMark')
                                            : '—'}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}
