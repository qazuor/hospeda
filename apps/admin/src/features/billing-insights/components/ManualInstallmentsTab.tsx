import { MARKET_TIMEZONE } from '@repo/utils';
import { Link } from '@tanstack/react-router';
import { Filter } from '@/components/screen-shell/Filter';
import { InsightPagination } from '@/components/screen-shell/InsightPagination';
import { QueryState } from '@/components/screen-shell/QueryState';
import { ReadTable } from '@/components/screen-shell/ReadTable';
import { useListSearch } from '@/components/screen-shell/useListSearch';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import {
    type ManualSearch,
    manualSearchDefaults,
    manualSearchSchema,
    useManualCharges
} from '../hooks/useCharges';
import { chargeStates } from './charges-columns';
import { InsightCustomer, insightLabel } from './InsightCustomer';
import { useInsightFormatting } from './insight-format';

const stateLabels = {
    MANUAL_AWAITING: 'admin-billing.insights.manual.awaiting',
    MANUAL_UNPAID: 'admin-billing.insights.manual.unpaid',
    PAID: 'admin-billing.insights.manual.registered',
    review: 'admin-billing.insights.charges.inReview'
} as const satisfies Record<ManualSearch['state'], string>;

const rowStateLabels = {
    ...chargeStates,
    MANUAL_AWAITING: stateLabels.MANUAL_AWAITING,
    MANUAL_UNPAID: stateLabels.MANUAL_UNPAID,
    PAID: stateLabels.PAID
} as const;

/** Lists manual payments and links to their subscription's installments section. */
export function ManualInstallmentsTab({
    search,
    onSearch
}: {
    readonly search: ManualSearch;
    readonly onSearch: (search: Partial<ManualSearch>) => void;
}) {
    const { t } = useTranslations();
    const { money, date, noData } = useInsightFormatting();
    const { setSearch, clearFilters, hasActiveFilters } = useListSearch({
        schema: manualSearchSchema,
        defaults: manualSearchDefaults,
        search,
        navigate: onSearch
    });
    const query = useManualCharges({ search });
    const rows = query.data?.items ?? [];
    const stale = query.isPlaceholderData;

    return (
        <>
            <Filter
                label={t('admin-billing.insights.trials.state')}
                value={search.state}
                required
                options={manualSearchSchema.shape.state
                    .unwrap()
                    .options.map((value) => ({ value, label: t(stateLabels[value]) }))}
                onChange={(state) => setSearch({ state })}
            />
            <QueryState
                query={query}
                isEmpty={!rows.length}
                emptyTitle={t('admin-billing.insights.manual.empty')}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={clearFilters}
            >
                <ReadTable
                    busy={stale}
                    columns={[
                        t('admin-billing.insights.columns.customer'),
                        t('admin-billing.insights.manual.period'),
                        t('admin-billing.insights.charges.amount'),
                        t('admin-billing.insights.manual.due'),
                        t('admin-billing.insights.trials.state')
                    ]}
                >
                    {rows.map((row) => {
                        const label =
                            insightLabel(row.customer?.displayName ?? null) ??
                            insightLabel(row.customer?.email ?? null) ??
                            noData;
                        const open =
                            row.state === 'MANUAL_AWAITING' || row.state === 'MANUAL_UNPAID';
                        return (
                            <tr
                                key={row.id}
                                className={stale ? 'opacity-50' : undefined}
                            >
                                <td>
                                    {row.subscriptionId && !stale ? (
                                        <Link
                                            className="underline"
                                            to={ADMIN_ROUTES.subscriptions.detail}
                                            params={{ subscriptionId: row.subscriptionId }}
                                            hash="pagos-manuales"
                                        >
                                            {label}
                                        </Link>
                                    ) : !row.subscriptionId && row.customer ? (
                                        <InsightCustomer
                                            customer={{
                                                ...row.customer,
                                                deleted: false,
                                                internal: row.internal
                                            }}
                                            stale={stale}
                                        />
                                    ) : (
                                        label
                                    )}
                                </td>
                                <td>{date(row.periodStart, MARKET_TIMEZONE)}</td>
                                <td>
                                    {row.amountKind === 'IN_REVIEW' && row.amountMinor === null
                                        ? t('admin-billing.insights.charges.noAmount')
                                        : money(row.amountMinor)}
                                    {open && (
                                        <span className="block text-muted-foreground">
                                            {t('admin-billing.insights.charges.expected')}
                                        </span>
                                    )}
                                </td>
                                <td>
                                    {/* The date only exists while a deadline is running. */}
                                    {row.dueAt
                                        ? date(row.dueAt, MARKET_TIMEZONE)
                                        : t(
                                              row.state === 'MANUAL_AWAITING'
                                                  ? 'admin-billing.insights.manual.noDeadline'
                                                  : 'admin-billing.insights.manual.dueNotApplicable'
                                          )}
                                </td>
                                <td>
                                    {row.inReview
                                        ? t(stateLabels.review)
                                        : row.state === null
                                          ? noData
                                          : t(rowStateLabels[row.state])}
                                </td>
                            </tr>
                        );
                    })}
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
