import { QueryState } from '@/components/screen-shell/QueryState';
import { useTranslations } from '@/hooks/use-translations';
import { useProjection } from '../hooks/useProjection';
import { useInsightFormatting } from './insight-format';

const monthFormat = new Intl.DateTimeFormat('es-AR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
});

/** Displays the six server-calculated months and discloses excluded subscriptions. */
export function ProjectionTable() {
    const query = useProjection();
    const { t, tPlural } = useTranslations();
    const { money, noData } = useInsightFormatting();
    const data = query.error ? undefined : query.data;
    return (
        <section
            className="space-y-3 rounded-lg border p-4"
            aria-labelledby="projection-title"
        >
            <h2
                id="projection-title"
                className="font-semibold"
            >
                {t('admin-billing.insights.projection.title')}
            </h2>
            <p>{t('admin-billing.insights.projection.assumption')}</p>
            {query.error && <p>{noData}</p>}
            <QueryState
                query={{ ...query, data }}
                isEmpty={!data}
                emptyTitle={noData}
            >
                {data && (
                    <>
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="text-left">
                                    <th scope="col">
                                        {t('admin-billing.insights.monthMoney.month')}
                                    </th>
                                    <th scope="col">
                                        {t('admin-billing.insights.projection.amount')}
                                    </th>
                                    <th scope="col">
                                        {t('admin-billing.insights.projection.charges')}
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {data.months.map(({ month, amountMinor, charges }) => (
                                    <tr
                                        key={month}
                                        className="border-t"
                                    >
                                        <th
                                            scope="row"
                                            className="py-2 text-left font-normal"
                                        >
                                            {monthFormat.format(new Date(`${month}-01T12:00:00Z`))}
                                        </th>
                                        <td>{money(amountMinor)}</td>
                                        <td>{charges}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        {data.unpricedCount > 0 && (
                            <p>
                                {tPlural(
                                    'admin-billing.insights.projection.unpriced',
                                    data.unpricedCount
                                )}
                            </p>
                        )}
                        {data.unscheduledCount > 0 && (
                            <p>
                                {tPlural(
                                    'admin-billing.insights.projection.unscheduled',
                                    data.unscheduledCount
                                )}
                            </p>
                        )}
                    </>
                )}
            </QueryState>
        </section>
    );
}
