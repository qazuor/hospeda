import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { MARKET_TIMEZONE } from '@repo/utils';
import { Filter } from '@/components/screen-shell/Filter';
import { InsightPagination } from '@/components/screen-shell/InsightPagination';
import { QueryState } from '@/components/screen-shell/QueryState';
import { ReadTable } from '@/components/screen-shell/ReadTable';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
import { useListSearch } from '@/components/screen-shell/useListSearch';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import {
    type TrialRow,
    type TrialSearch,
    trialSearchDefaults,
    trialSearchSchema,
    useTrials
} from '../hooks/useTrials';
import { InsightCustomer } from './InsightCustomer';
import { useInsightFormatting, useInsightVerticalLabel } from './insight-format';
import { TrialConversionTable } from './TrialConversionTable';

const views = {
    soon: 'admin-billing.insights.trials.soon',
    active: 'admin-billing.insights.trials.active',
    expired: 'admin-billing.insights.trials.finished'
} as const;
const states = {
    ACTIVE: 'admin-billing.insights.trials.running',
    EXPIRED: 'admin-billing.insights.trials.expired',
    CONVERTED: 'admin-billing.insights.trials.converted'
} as const satisfies Record<TrialRow['state'], string>;

/** Shows trial conversion and an independent, URL-driven list of trials. */
export function TrialsScreen({
    search: routeSearch,
    onSearch
}: {
    readonly search: TrialSearch;
    readonly onSearch: (search: Partial<TrialSearch>) => void;
}) {
    const { t, tPlural } = useTranslations();
    const verticalLabel = useInsightVerticalLabel();
    const { date, noData } = useInsightFormatting();
    const { search, setSearch, hasActiveFilters, clearFilters } = useListSearch({
        schema: trialSearchSchema,
        defaults: trialSearchDefaults,
        search: routeSearch,
        navigate: onSearch
    });
    const query = useTrials({ search });
    const rows = query.data?.items ?? [];
    const stale = query.isPlaceholderData;
    const view = search.view === 'converted' ? 'expired' : search.view;
    return (
        <ScreenShell
            title={t('admin-billing.insights.trials.title')}
            permissions={{ required: PermissionEnum.BILLING_SUBSCRIPTION_INSPECT, granted: true }}
        >
            <TrialConversionTable />
            <section className="space-y-4">
                <div className="flex flex-wrap items-end gap-3">
                    {(Object.keys(views) as (keyof typeof views)[]).map((key) => (
                        <Button
                            key={key}
                            type="button"
                            aria-pressed={view === key}
                            variant={view === key ? 'default' : 'outline'}
                            onClick={() => setSearch({ view: key })}
                        >
                            {t(views[key])}
                        </Button>
                    ))}
                    {view === 'expired' && (
                        <Filter
                            required
                            label={t('admin-billing.insights.trials.state')}
                            value={search.view}
                            onChange={(value) => setSearch({ view: value })}
                            options={[
                                { value: 'expired', label: t(states.EXPIRED) },
                                { value: 'converted', label: t(states.CONVERTED) }
                            ]}
                        />
                    )}
                    <Filter
                        label={t('admin-billing.insights.columns.vertical')}
                        value={search.vertical}
                        onChange={(vertical) => setSearch({ vertical })}
                        options={Object.values(VerticalEnum).map((value) => ({
                            value,
                            label: verticalLabel(value)
                        }))}
                    />
                    {hasActiveFilters && rows.length > 0 && (
                        <Button
                            type="button"
                            variant="outline"
                            onClick={clearFilters}
                        >
                            {t('admin-common.listStates.clearFilters')}
                        </Button>
                    )}
                </div>
                <QueryState
                    query={{ ...query, isPending: query.isPending || (stale && !rows.length) }}
                    isEmpty={!rows.length}
                    emptyTitle={t('admin-billing.insights.trials.empty')}
                    hasActiveFilters={hasActiveFilters}
                    onClearFilters={clearFilters}
                >
                    <ReadTable
                        busy={stale}
                        columns={[
                            t('admin-billing.insights.columns.customer'),
                            t('admin-billing.insights.columns.vertical'),
                            t('admin-billing.insights.trials.started'),
                            t('admin-billing.insights.trials.ends'),
                            t('admin-billing.insights.trials.paid'),
                            t('admin-billing.insights.trials.state')
                        ]}
                    >
                        {rows.map((row) => (
                            <tr
                                key={row.id}
                                className={stale ? 'opacity-50' : undefined}
                            >
                                <td>
                                    <InsightCustomer
                                        customer={row.customer}
                                        stale={stale}
                                    />
                                </td>
                                <td>{verticalLabel(row.vertical)}</td>
                                <td>{date(row.startedAt, MARKET_TIMEZONE)}</td>
                                <td>
                                    {date(row.endsAt, MARKET_TIMEZONE)}
                                    {row.daysLeft !== null && (
                                        <span className="block text-muted-foreground">
                                            {row.daysLeft === 0
                                                ? t('admin-billing.insights.trials.today')
                                                : tPlural(
                                                      'admin-billing.insights.trials.days',
                                                      row.daysLeft
                                                  )}
                                        </span>
                                    )}
                                </td>
                                <td>
                                    {row.paidAt === null
                                        ? row.state === 'CONVERTED'
                                            ? noData
                                            : t('admin-billing.insights.trials.notPaid')
                                        : date(row.paidAt, MARKET_TIMEZONE)}
                                </td>
                                <td>{t(states[row.state])}</td>
                            </tr>
                        ))}
                    </ReadTable>
                </QueryState>
                {query.data && (
                    <InsightPagination
                        page={search.page}
                        pagination={query.data.pagination}
                        stale={stale}
                        onPage={(page) => setSearch({ page })}
                    />
                )}
            </section>
        </ScreenShell>
    );
}
