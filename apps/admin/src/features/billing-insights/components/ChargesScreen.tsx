import { InsightsChargesQuerySchema, PermissionEnum, VerticalEnum } from '@repo/schemas';
import { useState } from 'react';
import { Filter } from '@/components/screen-shell/Filter';
import { InsightPagination } from '@/components/screen-shell/InsightPagination';
import { QueryState } from '@/components/screen-shell/QueryState';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
import { useListSearch } from '@/components/screen-shell/useListSearch';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import { type ChargeSearch, chargeSearchDefaults, useCharges } from '../hooks/useCharges';
import { ChargeCells, chargeSources, chargeStates } from './charges-columns';
import { useInsightVerticalLabel } from './insight-format';

const columns = [
    'admin-billing.insights.charges.date',
    'admin-billing.insights.columns.customer',
    'admin-billing.insights.charges.concept',
    'admin-billing.insights.charges.amount',
    'admin-billing.insights.charges.state',
    'admin-billing.insights.columns.method'
] as const;

/** Shows the authorized unified charges list, with URL-driven filters and paging. */
export function ChargesScreen({
    search: routeSearch,
    onSearch
}: {
    readonly search: ChargeSearch;
    readonly onSearch: (search: Partial<ChargeSearch>) => void;
}) {
    const { t } = useTranslations();
    const verticalLabel = useInsightVerticalLabel();
    const { search, setSearch, clearFilters, hasActiveFilters } = useListSearch({
        schema: InsightsChargesQuerySchema,
        defaults: chargeSearchDefaults,
        search: routeSearch,
        navigate: onSearch
    });
    const query = useCharges({ search });
    const rows = query.data?.items ?? [];
    const pagination = query.data?.pagination;
    const stale = query.isPlaceholderData;
    const [urlText, setUrlText] = useState(search.q);
    const [draft, setDraft] = useState(search.q ?? '');
    if (urlText !== search.q) {
        setUrlText(search.q);
        setDraft(search.q ?? '');
    }
    const clear = () => {
        setDraft('');
        clearFilters();
    };
    return (
        <ScreenShell
            title={t('admin-billing.insights.charges.title')}
            permissions={{ required: PermissionEnum.BILLING_SUBSCRIPTION_INSPECT, granted: true }}
        >
            <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(event) => {
                    event.preventDefault();
                    setSearch({ q: draft.trim() || undefined });
                }}
            >
                <label className="grid gap-1">
                    {t('admin-billing.insights.search')}
                    <input
                        className="rounded border bg-background px-3 py-2"
                        type="search"
                        maxLength={255}
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                    />
                </label>
                <Button type="submit">{t('admin-billing.insights.apply')}</Button>
                <label className="flex items-center gap-2">
                    <input
                        type="checkbox"
                        checked={search.includeInternal ?? false}
                        onChange={(event) =>
                            setSearch({ includeInternal: event.target.checked || undefined })
                        }
                    />
                    {t('admin-billing.insights.includeInternal')}
                </label>
            </form>
            <div className="flex flex-wrap items-end gap-3">
                <Filter
                    label={t('admin-billing.insights.charges.state')}
                    value={search.state}
                    onChange={(state) => setSearch({ state })}
                    options={InsightsChargesQuerySchema.shape.state
                        .unwrap()
                        .options.map((value) => ({ value, label: t(chargeStates[value]) }))}
                />
                <Filter
                    label={t('admin-billing.insights.charges.source')}
                    value={search.source}
                    onChange={(source) => setSearch({ source })}
                    options={InsightsChargesQuerySchema.shape.source
                        .unwrap()
                        .options.map((value) => ({ value, label: t(chargeSources[value]) }))}
                />
                <Filter
                    label={t('admin-billing.insights.charges.concept')}
                    value={search.concept}
                    onChange={(concept) => setSearch({ concept })}
                    options={InsightsChargesQuerySchema.shape.concept
                        .unwrap()
                        .options.map((value) => ({
                            value,
                            label: t('admin-billing.insights.agreement')
                        }))}
                />
                <Filter
                    label={t('admin-billing.insights.columns.vertical')}
                    value={search.vertical}
                    onChange={(vertical) => setSearch({ vertical })}
                    options={Object.values(VerticalEnum).map((value) => ({
                        value,
                        label: verticalLabel(value)
                    }))}
                />
                <Filter
                    label={t('admin-billing.insights.charges.review')}
                    value={search.inReview === undefined ? undefined : String(search.inReview)}
                    onChange={(value) =>
                        setSearch({ inReview: value === undefined ? undefined : value === 'true' })
                    }
                    options={[
                        { value: 'true', label: t('admin-billing.insights.charges.inReview') },
                        { value: 'false', label: t('admin-billing.insights.charges.notInReview') }
                    ]}
                />
                {(['from', 'to'] as const).map((key) => (
                    <label
                        key={key}
                        className="grid gap-1"
                    >
                        {t(`admin-billing.insights.charges.${key}`)}
                        <input
                            className="rounded border bg-background px-3 py-2"
                            type="date"
                            value={search[key] ?? ''}
                            onChange={(event) =>
                                setSearch({ [key]: event.target.value || undefined })
                            }
                        />
                    </label>
                ))}
                <Filter
                    label={t('admin-billing.insights.sort')}
                    value={search.sort}
                    onChange={(sort) => setSearch({ sort })}
                    required
                    options={[
                        { value: 'date', label: t('admin-billing.insights.charges.date') },
                        { value: 'dueAt', label: t('admin-billing.insights.charges.dueAt') }
                    ]}
                />
                {hasActiveFilters && rows.length > 0 && (
                    <Button
                        type="button"
                        variant="outline"
                        onClick={clear}
                    >
                        {t('admin-common.listStates.clearFilters')}
                    </Button>
                )}
            </div>
            {search.vertical && (
                <p className="text-muted-foreground text-sm">
                    {t('admin-billing.insights.charges.agreementVerticalNote')}
                </p>
            )}
            <QueryState
                query={{ ...query, isPending: query.isPending || (stale && !rows.length) }}
                isEmpty={!rows.length}
                emptyTitle={t('admin-billing.insights.charges.empty')}
                filteredEmptyTitle={t('admin-billing.insights.charges.filteredEmpty')}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={clear}
            >
                <div
                    className="overflow-x-auto rounded-lg border"
                    aria-busy={stale}
                >
                    <table className="w-full text-left text-sm">
                        <thead className="bg-muted">
                            <tr>
                                {columns.map((key) => (
                                    <th
                                        scope="col"
                                        className="p-3"
                                        key={key}
                                    >
                                        {t(key)}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => (
                                <tr
                                    key={`${row.source}:${row.id}`}
                                    className={stale ? 'border-t opacity-50' : 'border-t'}
                                >
                                    <ChargeCells
                                        row={row}
                                        stale={stale}
                                    />
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </QueryState>
            {pagination && (
                <InsightPagination
                    page={search.page}
                    pagination={pagination}
                    stale={stale}
                    onPage={(page) => setSearch({ page })}
                />
            )}
        </ScreenShell>
    );
}
