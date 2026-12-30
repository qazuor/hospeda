import { AlertTriangleIcon } from '@repo/icons';
import type { AgreementBlockingRow } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { PROPOSAL_VERTICAL_KEYS } from '@/features/billing-proposals/lib/proposal-vertical-labels';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { looseStatusKey } from '../lib/agreement-format';

/** What blocks an agreement, one row each, with a link to where staff can solve it. */
export function AgreementBlockingList({
    rows,
    userId
}: {
    readonly rows: readonly AgreementBlockingRow[];
    /** The customer, to open the permanent grants already filtered. */
    readonly userId?: string;
}) {
    const { t } = useTranslations();
    if (rows.length === 0) return null;
    return (
        <ul
            aria-label={t('admin-billing.agreements.blocking.title')}
            className="space-y-2"
        >
            {rows.map((row) => (
                <li
                    key={`${row.kind}-${row.id}-${row.vertical}`}
                    className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm"
                >
                    <AlertTriangleIcon
                        className="h-4 w-4"
                        aria-hidden="true"
                    />
                    <span className="font-medium">{t(PROPOSAL_VERTICAL_KEYS[row.vertical])}</span>
                    <span>{t(`admin-billing.agreements.blocking.kind.${row.kind}`)}</span>
                    <span>{t(looseStatusKey({ status: row.status }))}</span>
                    {(row.paymentMethod === 'CARD' || row.paymentMethod === 'MANUAL') && (
                        <span>
                            {t(`admin-billing.agreements.paymentMethod.${row.paymentMethod}`)}
                        </span>
                    )}
                    {row.kind === 'SUBSCRIPTION' ? (
                        <Link
                            to={ADMIN_ROUTES.subscriptions.detail}
                            params={{ subscriptionId: row.id }}
                            className="text-primary underline underline-offset-4"
                        >
                            {t('admin-billing.agreements.blocking.openSubscription')}
                        </Link>
                    ) : (
                        <Link
                            to="/clientes/accesos-permanentes"
                            search={userId ? { userId } : {}}
                            className="text-primary underline underline-offset-4"
                        >
                            {t('admin-billing.agreements.blocking.openGrants')}
                        </Link>
                    )}
                </li>
            ))}
        </ul>
    );
}
