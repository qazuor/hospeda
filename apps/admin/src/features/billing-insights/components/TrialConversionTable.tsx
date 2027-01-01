import { QueryState } from '@/components/screen-shell/QueryState';
import { ReadTable } from '@/components/screen-shell/ReadTable';
import { useTranslations } from '@/hooks/use-translations';
import { useTrialConversion } from '../hooks/useTrials';

const percent = new Intl.NumberFormat('es-AR', { style: 'percent', maximumFractionDigits: 1 });
const monthLabel = new Intl.DateTimeFormat('es-AR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
});

/** Shows the monthly conversion cohorts, including partial months and unknown rates. */
export function TrialConversionTable() {
    const { t } = useTranslations();
    const query = useTrialConversion();
    return (
        <section className="space-y-3">
            <h2 className="font-semibold">{t('admin-billing.insights.trials.conversion')}</h2>
            <p>{t('admin-billing.insights.trials.conversionDefinition')}</p>
            <QueryState
                query={query}
                isEmpty={!query.data?.length}
                emptyTitle={t('admin-billing.insights.noData')}
            >
                <ReadTable
                    columns={[
                        t('admin-billing.insights.trials.month'),
                        t('admin-billing.insights.trials.finished'),
                        t('admin-billing.insights.trials.paid'),
                        t('admin-billing.insights.trials.rate')
                    ]}
                >
                    {query.data?.map(({ month, ended, converted, rate, partial }) => (
                        <tr key={month}>
                            <td>
                                {monthLabel.format(new Date(`${month}-01T00:00:00Z`))}
                                {partial && ` (${t('admin-billing.insights.trials.partial')})`}
                            </td>
                            <td>{ended}</td>
                            <td>{converted}</td>
                            <td>
                                {ended === 0 || rate === null
                                    ? t('admin-billing.insights.noData')
                                    : percent.format(rate)}
                            </td>
                        </tr>
                    ))}
                </ReadTable>
            </QueryState>
        </section>
    );
}
