import { PermissionEnum } from '@repo/schemas';
import { MARKET_TIMEZONE, startOfMarketDay } from '@repo/utils';
import { Link } from '@tanstack/react-router';
import { Filter } from '@/components/screen-shell/Filter';
import { InsightPagination } from '@/components/screen-shell/InsightPagination';
import { QueryState } from '@/components/screen-shell/QueryState';
import { ReadTable } from '@/components/screen-shell/ReadTable';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
import { useListSearch } from '@/components/screen-shell/useListSearch';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import type { ManualSearch } from '../hooks/useCharges';
import {
    type UnpaidRow,
    type UnpaidSearch,
    unpaidSearchDefaults,
    unpaidSearchSchema,
    useUnpaid
} from '../hooks/useUnpaid';
import { InsightCustomer, insightLabel } from './InsightCustomer';
import { useInsightFormatting } from './insight-format';
import { ManualInstallmentsTab } from './ManualInstallmentsTab';

const states = {
    grace: 'admin-billing.insights.unpaid.grace',
    suspended: 'admin-billing.insights.unpaid.suspended',
    overdue: 'admin-billing.insights.unpaid.overdue'
} as const satisfies Record<UnpaidRow['state'], string>;
const causes = {
    CHARGEBACK: 'admin-billing.insights.unpaid.chargeback',
    ARREARS: 'admin-billing.insights.unpaid.arrears'
} as const satisfies Record<UnpaidRow['cause'], string>;
const suspension = new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
    hour12: false,
    timeZone: MARKET_TIMEZONE
});

function GraceDeadline({ value }: { readonly value: string | null }) {
    const { t, tPlural } = useTranslations();
    const now = new Date();
    const deadline = value === null ? null : new Date(value);
    const days =
        deadline && deadline > now
            ? Math.round(
                  (startOfMarketDay({ instant: deadline }).getTime() -
                      startOfMarketDay({ instant: now }).getTime()) /
                      86_400_000
              )
            : null;
    return (
        <span className="block text-muted-foreground">
            {t('admin-billing.insights.unpaid.suspension', {
                date: deadline ? suspension.format(deadline) : t('admin-billing.insights.noData')
            })}
            {days !== null &&
                days > 0 &&
                ` (${tPlural('admin-billing.insights.trials.days', days)})`}
        </span>
    );
}

/** Shows the unpaid subscription list under the shared manual payments route. */
export function UnpaidScreen({
    search,
    onSearch
}: {
    readonly search: UnpaidSearch | ManualSearch;
    readonly onSearch: (search: Partial<UnpaidSearch> | Partial<ManualSearch>) => void;
}) {
    const { t } = useTranslations();
    return (
        <ScreenShell
            title={t('admin-billing.insights.unpaid.title')}
            permissions={{ required: PermissionEnum.BILLING_SUBSCRIPTION_INSPECT, granted: true }}
        >
            <nav className="flex gap-4">
                <Link
                    to="/clientes/pagos-manuales"
                    search={{ tab: 'unpaid' }}
                    aria-current={search.tab === 'unpaid' ? 'page' : undefined}
                    className="underline"
                >
                    {t('admin-billing.insights.unpaid.tab')}
                </Link>
                <Link
                    to="/clientes/pagos-manuales"
                    search={{ tab: 'manual' }}
                    aria-current={search.tab === 'manual' ? 'page' : undefined}
                    className="underline"
                >
                    {t('admin-billing.insights.manual.tab')}
                </Link>
            </nav>
            {search.tab === 'manual' ? (
                <ManualInstallmentsTab
                    search={search}
                    onSearch={(next) => onSearch({ ...next, tab: 'manual' })}
                />
            ) : (
                <UnpaidTab
                    search={search}
                    onSearch={(next) => onSearch({ ...next, tab: 'unpaid' })}
                />
            )}
        </ScreenShell>
    );
}

function UnpaidTab({
    search: routeSearch,
    onSearch
}: {
    readonly search: UnpaidSearch;
    readonly onSearch: (search: Partial<UnpaidSearch>) => void;
}) {
    const { t } = useTranslations();
    const { money, date, noData } = useInsightFormatting();
    const { search, setSearch, hasActiveFilters, clearFilters } = useListSearch({
        schema: unpaidSearchSchema,
        defaults: unpaidSearchDefaults,
        search: routeSearch,
        navigate: onSearch
    });
    const query = useUnpaid({ search });
    const rows = query.data?.items ?? [];
    const stale = query.isPlaceholderData;
    return (
        <>
            <div className="flex flex-wrap items-end gap-3">
                <Filter
                    label={t('admin-billing.insights.trials.state')}
                    value={search.state}
                    onChange={(state) => setSearch({ state })}
                    options={unpaidSearchSchema.shape.state.unwrap().options.map((value) => ({
                        value,
                        label:
                            value === 'overdue'
                                ? t('admin-billing.insights.unpaid.overdueFilter')
                                : t(states[value])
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
                emptyTitle={t('admin-billing.insights.unpaid.empty')}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={clearFilters}
            >
                <ReadTable
                    busy={stale}
                    columns={[
                        t('admin-billing.insights.columns.customer'),
                        t('admin-billing.insights.columns.plan'),
                        t('admin-billing.insights.unpaid.amount'),
                        t('admin-billing.insights.trials.state'),
                        t('admin-billing.insights.unpaid.since'),
                        t('admin-billing.insights.unpaid.cause')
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
                                    subscriptionId={row.id}
                                    stale={stale}
                                />
                            </td>
                            {/* Only an agreement's payer has neither plan nor vertical. */}
                            <td>
                                {insightLabel(row.plan) ??
                                    (row.vertical === null
                                        ? t('admin-billing.insights.agreement')
                                        : noData)}
                            </td>
                            <td>{money(row.amountMinor)}</td>
                            <td>
                                {t(states[row.state])}
                                {row.state === 'grace' && <GraceDeadline value={row.suspendsAt} />}
                            </td>
                            <td>{date(row.since, MARKET_TIMEZONE)}</td>
                            <td>{t(causes[row.cause])}</td>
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
        </>
    );
}
