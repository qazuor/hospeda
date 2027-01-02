import { QueryState } from '@/components/screen-shell/QueryState';
import { ReadTable } from '@/components/screen-shell/ReadTable';
import { useTranslations } from '@/hooks/use-translations';
import { type MrrSummary, useMrr } from '../hooks/useMrr';
import { insightLabel } from './InsightCustomer';
import { useInsightFormatting, useInsightVerticalLabel } from './insight-format';

function MrrBreakdown({ data }: { readonly data: MrrSummary }) {
    const { t, tPlural } = useTranslations();
    const { money, noData } = useInsightFormatting();
    const verticalLabel = useInsightVerticalLabel();
    const value = t('admin-billing.insights.business.mrr');
    return (
        <>
            <div className="grid gap-4 xl:grid-cols-3">
                <ReadTable columns={[t('admin-billing.insights.business.kind'), value]}>
                    <tr>
                        <td>{t('admin-billing.insights.business.principal')}</td>
                        <td>{money(data.byKind.principal.mrrMinor)}</td>
                    </tr>
                    <tr>
                        <td>{t('admin-billing.insights.business.addon')}</td>
                        <td>{money(data.byKind.addon.mrrMinor)}</td>
                    </tr>
                    <tr>
                        <td>{t('admin-billing.insights.agreement')}</td>
                        <td>{money(data.byKind.agreement.mrrMinor)}</td>
                    </tr>
                </ReadTable>
                <ReadTable columns={[t('admin-billing.insights.columns.vertical'), value]}>
                    {data.byVertical.map((row) => (
                        <tr key={row.vertical ?? ''}>
                            <td>{verticalLabel(row.vertical)}</td>
                            <td>{money(row.mrrMinor)}</td>
                        </tr>
                    ))}
                    {!data.byVertical.length && (
                        <tr>
                            <td colSpan={2}>{noData}</td>
                        </tr>
                    )}
                </ReadTable>
                <ReadTable
                    columns={[
                        t('admin-billing.insights.columns.plan'),
                        t('admin-billing.insights.columns.vertical'),
                        value
                    ]}
                >
                    {data.byPlan.map((row) => (
                        <tr key={`${row.planId}:${row.vertical}`}>
                            <td>{insightLabel(row.planName) ?? noData}</td>
                            <td>{verticalLabel(row.vertical)}</td>
                            <td>{money(row.mrrMinor)}</td>
                        </tr>
                    ))}
                    {!data.byPlan.length && (
                        <tr>
                            <td colSpan={3}>{noData}</td>
                        </tr>
                    )}
                </ReadTable>
            </div>
            <ul className="space-y-1">
                <li>
                    {t('admin-billing.insights.business.leaving', {
                        amount: money(data.leaving.mrrMinor)
                    })}{' '}
                    (
                    {tPlural(
                        'admin-billing.insights.business.leavingCount',
                        data.leaving.subscriptions
                    )}
                    )
                </li>
                {data.leaving.unpricedCount > 0 && (
                    <li>
                        {tPlural(
                            'admin-billing.insights.business.leavingUnpriced',
                            data.leaving.unpricedCount
                        )}
                    </li>
                )}
                <li>
                    {t('admin-billing.insights.business.promos', {
                        amount: money(data.temporaryPromosMinor)
                    })}
                </li>
                <li>{tPlural('admin-billing.insights.business.free', data.free.customers)}</li>
                {data.unpricedCount > 0 && (
                    <li>
                        {tPlural('admin-billing.insights.business.unpriced', data.unpricedCount)}
                    </li>
                )}
            </ul>
        </>
    );
}

/** Shows the server's monthly revenue total and breakdown with an independent failure state. */
export function MrrSection() {
    const { t, tPlural } = useTranslations();
    const { money, noData } = useInsightFormatting();
    const query = useMrr();
    const data = query.data;
    return (
        <section className="space-y-4">
            <h2 className="font-semibold">{t('admin-billing.insights.business.heading')}</h2>
            {!query.isPending && (
                <div className="grid grid-cols-2 gap-4 rounded-lg border p-4">
                    <div>
                        <div>{t('admin-billing.insights.business.mrr')}</div>
                        <div className="font-semibold text-3xl">
                            {data ? money(data.total.mrrMinor) : noData}
                        </div>
                    </div>
                    <div>
                        <div>{t('admin-billing.insights.business.customers')}</div>
                        <div className="font-semibold text-3xl">
                            {data
                                ? tPlural(
                                      'admin-billing.insights.business.customerCount',
                                      data.customers
                                  )
                                : noData}
                        </div>
                    </div>
                </div>
            )}
            <QueryState
                query={query}
                isEmpty={!data}
                emptyTitle={noData}
            >
                {data && <MrrBreakdown data={data} />}
            </QueryState>
            <p className="text-muted-foreground text-sm">
                {t('admin-billing.insights.business.definition')}
            </p>
        </section>
    );
}
