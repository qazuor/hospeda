import { BILLING_CYCLES, PermissionEnum, SUBSCRIBER_SITUATIONS, VerticalEnum } from '@repo/schemas';
import { useState } from 'react';
import { Filter } from '@/components/screen-shell/Filter';
import { InsightPagination } from '@/components/screen-shell/InsightPagination';
import { QueryState } from '@/components/screen-shell/QueryState';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import {
    parseSubscriberSearch,
    type SubscriberSearch,
    useSubscribers
} from '../hooks/useSubscribers';
import { useInsightVerticalLabel } from './insight-format';
import { SubscriberSummaryCards } from './SubscriberSummaryCards';
import { SubscriberCells } from './subscribers-columns';

const columns = [
    'customer',
    'vertical',
    'situation',
    'plan',
    'amount',
    'nextCharge',
    'lastCharge',
    'method'
] as const;
const sorts = ['nextChargeAt', 'amount', 'customer', 'since'] as const;

/** URL-controlled list of subscribers with server filters, sorting and pagination. */
export function SubscribersScreen({
    search,
    onSearch
}: {
    readonly search: SubscriberSearch;
    readonly onSearch: (search: SubscriberSearch) => void;
}) {
    const { t } = useTranslations();
    const verticalLabel = useInsightVerticalLabel();
    const query = useSubscribers(search);
    const [draft, setDraft] = useState(search.q ?? '');
    const [urlText, setUrlText] = useState(search.q);
    if (urlText !== search.q) {
        setUrlText(search.q);
        setDraft(search.q ?? '');
    }
    const filter = (patch: Partial<SubscriberSearch>) =>
        onSearch(parseSubscriberSearch({ ...search, ...patch, page: 1 }));
    const clear = () => {
        setDraft('');
        onSearch(parseSubscriberSearch({}));
    };
    const active = Boolean(
        search.q ||
            search.vertical ||
            search.situation ||
            search.planId ||
            search.cycle ||
            search.paymentMethod ||
            search.nextChargeFrom ||
            search.nextChargeTo ||
            search.includeInternal
    );
    const rows = query.data?.items ?? [];
    const pagination = query.data?.pagination;
    const includeInternal = (value: boolean) => filter({ includeInternal: value });
    return (
        <ScreenShell
            title={t('admin-billing.insights.subscribers')}
            permissions={{ required: PermissionEnum.BILLING_SUBSCRIPTION_INSPECT, granted: true }}
        >
            <SubscriberSummaryCards />
            <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(event) => {
                    event.preventDefault();
                    filter({ q: draft.trim() || undefined });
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
                        onChange={(event) => includeInternal(event.target.checked)}
                    />
                    {t('admin-billing.insights.includeInternal')}
                </label>
            </form>
            <div className="flex flex-wrap gap-3">
                <Filter
                    label={t('admin-billing.insights.columns.situation')}
                    value={search.situation}
                    onChange={(situation) => filter({ situation })}
                    options={SUBSCRIBER_SITUATIONS.map((value) => ({
                        value,
                        label: t(`admin-billing.insights.situations.${value}`)
                    }))}
                />
                <Filter
                    label={t('admin-billing.insights.columns.vertical')}
                    value={search.vertical}
                    onChange={(vertical) => filter({ vertical })}
                    options={[
                        ...new Set([
                            ...Object.values(VerticalEnum),
                            'agreement',
                            ...(search.vertical ? [search.vertical] : [])
                        ])
                    ].map((value) => ({ value, label: verticalLabel(value) }))}
                />
                <Filter
                    label={t('admin-billing.insights.cycle')}
                    value={search.cycle}
                    onChange={(cycle) => filter({ cycle })}
                    options={BILLING_CYCLES.map((value) => ({
                        value,
                        label: t(`admin-billing.insights.cycleLabels.${value}`)
                    }))}
                />
                <Filter
                    label={t('admin-billing.insights.columns.method')}
                    value={search.paymentMethod}
                    onChange={(paymentMethod) => filter({ paymentMethod })}
                    options={(['CARD', 'MANUAL'] as const).map((value) => ({
                        value,
                        label: t(`admin-billing.insights.methods.${value}`)
                    }))}
                />
                {(['nextChargeFrom', 'nextChargeTo'] as const).map((key) => (
                    <label
                        key={key}
                        className="grid gap-1"
                    >
                        {t(`admin-billing.insights.${key}`)}
                        <input
                            className="rounded border bg-background px-3 py-2"
                            type="date"
                            value={search[key] ?? ''}
                            onChange={(event) => filter({ [key]: event.target.value || undefined })}
                        />
                    </label>
                ))}
                <Filter
                    label={t('admin-billing.insights.sort')}
                    value={search.sort}
                    onChange={(sort) => filter({ sort })}
                    required
                    options={sorts.map((value) => ({
                        value,
                        label: t(`admin-billing.insights.sortFields.${value}`)
                    }))}
                />
                <Filter
                    label={t('admin-billing.insights.order')}
                    value={search.order}
                    onChange={(order) => filter({ order })}
                    required
                    options={(['asc', 'desc'] as const).map((value) => ({
                        value,
                        label: t(`admin-billing.insights.${value}`)
                    }))}
                />
                {active && rows.length > 0 && (
                    <Button
                        type="button"
                        variant="outline"
                        onClick={clear}
                    >
                        {t('admin-common.listStates.clearFilters')}
                    </Button>
                )}
            </div>
            <QueryState
                query={query}
                isEmpty={!rows.length}
                emptyTitle={t('admin-billing.insights.empty')}
                filteredEmptyTitle={t('admin-billing.insights.filteredEmpty')}
                hasActiveFilters={active}
                onClearFilters={clear}
                emptyAction={
                    search.q && !search.includeInternal ? (
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => includeInternal(true)}
                        >
                            {t('admin-billing.insights.includeInternal')}
                        </Button>
                    ) : undefined
                }
            >
                <div
                    className="overflow-x-auto rounded-lg border"
                    aria-busy={query.isPlaceholderData}
                >
                    <table className="w-full text-left text-sm">
                        <thead className="bg-muted">
                            <tr>
                                {columns.map((key) => (
                                    <th
                                        key={key}
                                        scope="col"
                                        className="p-3"
                                    >
                                        {t(`admin-billing.insights.columns.${key}`)}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => (
                                <tr
                                    key={JSON.stringify([
                                        row.customer?.id,
                                        row.vertical,
                                        row.subscriptionId
                                    ])}
                                    className="border-t"
                                >
                                    <SubscriberCells row={row} />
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
                    stale={query.isPlaceholderData}
                    onPage={(page) => onSearch({ ...search, page })}
                />
            )}
        </ScreenShell>
    );
}
