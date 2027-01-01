import type { AgreementBlockingRow } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { PROPOSAL_VERTICAL_KEYS } from '@/features/billing-proposals/lib/proposal-vertical-labels';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { looseStatusKey } from '../lib/agreement-format';

/** Existing titles with links to the tools that manage them. */
export function AgreementBlockingList({
    rows,
    userId
}: {
    readonly rows: readonly AgreementBlockingRow[];
    readonly userId?: string;
}) {
    const { t } = useTranslations();
    return (
        <ul className="space-y-2">
            {rows.map((row) => (
                <li
                    key={`${row.kind}-${row.id}-${row.vertical}`}
                    className="flex flex-wrap gap-2 rounded-md border p-3 text-sm"
                >
                    <span>{t(PROPOSAL_VERTICAL_KEYS[row.vertical])}</span>
                    <span>{t(`admin-billing.agreements.blocking.kind.${row.kind}`)}</span>
                    <span>{t(looseStatusKey({ status: row.status }))}</span>
                    {row.kind === 'SUBSCRIPTION' ? (
                        <Link
                            to={ADMIN_ROUTES.subscriptions.detail}
                            params={{ subscriptionId: row.id }}
                            className="text-primary underline"
                        >
                            {t('admin-billing.agreements.blocking.openSubscription')}
                        </Link>
                    ) : (
                        <Link
                            to={ADMIN_ROUTES.permanentGrants.list}
                            search={userId ? { userId } : {}}
                            className="text-primary underline"
                        >
                            {t('admin-billing.agreements.blocking.openGrants')}
                        </Link>
                    )}
                </li>
            ))}
        </ul>
    );
}
