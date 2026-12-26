import type { TranslationKey } from '@repo/i18n';
import type { AdminSubscriptionListItemHttp, AdminSubscriptionListQuery } from '@repo/schemas';
import { PermissionEnum, VerticalEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import type { DataTableColumn, DataTableSort } from '@/components/table/DataTable';
import { DataTable } from '@/components/table/DataTable';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { isApiContractError } from '@/lib/errors';
import { formatDateWithTime } from '@/lib/format-helpers';
import type { AdminSubscriptionStatus } from '../hooks/useAdminSubscriptions';
import { useAdminSubscriptions } from '../hooks/useAdminSubscriptions';

const SEARCH_DEBOUNCE_MS = 300;

const STATUS_VALUES: readonly AdminSubscriptionStatus[] = [
    'PENDING_AUTHORIZATION',
    'ABANDONED',
    'ACTIVE',
    'GRACE_PERIOD',
    'PAUSED',
    'SUSPENDED',
    'CANCEL_SCHEDULED',
    'CANCELLED',
    'CHARGE_DECLINED'
];

const VERTICAL_VALUES: readonly VerticalEnum[] = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE,
    VerticalEnum.TOURIST,
    VerticalEnum.PARTNER
];

type Item = AdminSubscriptionListItemHttp;

/**
 * Administrative subscription list. A user with `BILLING_SUBSCRIPTION_INSPECT`
 * can find a subscription by the owner email/name or a UUID, filter by vertical
 * and status, and open its detail.
 */
export function SubscriptionsListScreen(props: {
    filters: AdminSubscriptionListQuery;
    onSearchChange: (q: string | undefined) => void;
    onFiltersChange: (filters: Partial<AdminSubscriptionListQuery>) => void;
}) {
    return (
        <PermissionGate permissions={[PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]}>
            <SubscriptionsBody {...props} />
        </PermissionGate>
    );
}

function SubscriptionsBody({
    filters,
    onSearchChange,
    onFiltersChange
}: Parameters<typeof SubscriptionsListScreen>[0]) {
    const { t, locale } = useTranslations();
    const { page, pageSize, q, vertical, status } = filters;
    const [draft, setDraft] = useState({ location: filters, value: q ?? '' });
    if (draft.location !== filters) setDraft({ location: filters, value: q ?? '' });
    const search = draft.location === filters ? draft.value : (q ?? '');
    const [sort, setSort] = useState<DataTableSort>([]);
    const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>({});
    useEffect(() => {
        const next = search.trim().slice(0, 254).trimEnd() || undefined;
        if (next === q) return;
        const timer = setTimeout(() => onSearchChange(next), SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [search, q, onSearchChange]);

    const query = useAdminSubscriptions(filters);

    const columns = useMemo<ReadonlyArray<DataTableColumn<Item>>>(() => {
        const statusLabel = (value: AdminSubscriptionStatus): string =>
            t(`admin-billing.subscriptionAdmin.statuses.${value}` as TranslationKey);
        const classLabel = (value: Item['class']): string =>
            t(`admin-billing.subscriptionAdmin.classes.${value}` as TranslationKey);
        const verticalLabel = (value: VerticalEnum): string =>
            t(`admin-billing.subscriptionAdmin.verticals.${value}` as TranslationKey);
        const cycleLabel = (value: NonNullable<Item['cycle']>): string =>
            t(`admin-billing.subscriptionAdmin.cycles.${value}` as TranslationKey);
        const unknown = t('admin-billing.subscriptionAdmin.unknownValue');

        return [
            {
                id: 'owner',
                header: t('admin-billing.subscriptionAdmin.columns.owner'),
                enableSorting: false,
                cell: ({ row }) => (
                    <Link
                        to="/billing/subscriptions/$subscriptionId"
                        params={{ subscriptionId: row.id }}
                        data-testid="subscriptions-row"
                        className="underline-offset-4 hover:underline"
                    >
                        {row.owner ? row.owner.email : unknown}
                        {row.owner?.deleted ? (
                            <span className="text-muted-foreground">
                                {' '}
                                ({t('admin-billing.subscriptionAdmin.deletedOwner')})
                            </span>
                        ) : null}
                    </Link>
                )
            },
            {
                id: 'name',
                header: t('admin-billing.subscriptionAdmin.columns.name'),
                enableSorting: false,
                cell: ({ row }) => row.owner?.displayName ?? unknown
            },
            {
                id: 'vertical',
                header: t('admin-billing.subscriptionAdmin.columns.vertical'),
                enableSorting: false,
                cell: ({ row }) => (row.vertical ? verticalLabel(row.vertical) : unknown)
            },
            {
                id: 'plan',
                header: t('admin-billing.subscriptionAdmin.columns.plan'),
                enableSorting: false,
                cell: ({ row }) => row.plan?.planName ?? unknown
            },
            {
                id: 'class',
                header: t('admin-billing.subscriptionAdmin.columns.class'),
                enableSorting: false,
                cell: ({ row }) => classLabel(row.class)
            },
            {
                id: 'status',
                header: t('admin-billing.subscriptionAdmin.columns.status'),
                enableSorting: false,
                cell: ({ row }) => statusLabel(row.status)
            },
            {
                id: 'cycle',
                header: t('admin-billing.subscriptionAdmin.columns.cycle'),
                enableSorting: false,
                cell: ({ row }) => (row.cycle ? cycleLabel(row.cycle) : unknown)
            },
            {
                id: 'nextCharge',
                header: t('admin-billing.subscriptionAdmin.columns.nextCharge'),
                enableSorting: false,
                cell: ({ row }) =>
                    row.nextChargeAt
                        ? formatDateWithTime({ date: row.nextChargeAt, locale })
                        : unknown
            },
            {
                id: 'createdAt',
                header: t('admin-billing.subscriptionAdmin.columns.createdAt'),
                enableSorting: false,
                cell: ({ row }) => formatDateWithTime({ date: row.createdAt, locale })
            }
        ];
    }, [t, locale]);

    const data = query.data;

    return (
        <div
            data-testid="subscriptions-list"
            className="space-y-4"
        >
            <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-sm">
                    <span>{t('admin-billing.subscriptionAdmin.searchLabel')}</span>
                    <input
                        data-testid="subscriptions-search"
                        className="rounded border px-3 py-2"
                        type="search"
                        value={search}
                        placeholder={t('admin-billing.subscriptionAdmin.searchPlaceholder')}
                        onChange={(event) => {
                            setDraft({ location: filters, value: event.target.value });
                        }}
                    />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                    <span>{t('admin-billing.subscriptionAdmin.verticalFilter')}</span>
                    <select
                        data-testid="subscriptions-filter-vertical"
                        className="rounded border px-3 py-2"
                        value={vertical ?? ''}
                        onChange={(event) => {
                            onFiltersChange({
                                vertical: (event.target.value || undefined) as
                                    | VerticalEnum
                                    | undefined,
                                page: 1
                            });
                        }}
                    >
                        <option value="">
                            {t('admin-billing.subscriptionAdmin.allVerticals')}
                        </option>
                        {VERTICAL_VALUES.map((value) => (
                            <option
                                key={value}
                                value={value}
                            >
                                {t(
                                    `admin-billing.subscriptionAdmin.verticals.${value}` as TranslationKey
                                )}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                    <span>{t('admin-billing.subscriptionAdmin.statusFilter')}</span>
                    <select
                        data-testid="subscriptions-filter-status"
                        className="rounded border px-3 py-2"
                        value={status ?? ''}
                        onChange={(event) => {
                            onFiltersChange({
                                status: (event.target.value || undefined) as
                                    | AdminSubscriptionStatus
                                    | undefined,
                                page: 1
                            });
                        }}
                    >
                        <option value="">{t('admin-billing.subscriptionAdmin.allStatuses')}</option>
                        {STATUS_VALUES.map((value) => (
                            <option
                                key={value}
                                value={value}
                            >
                                {t(
                                    `admin-billing.subscriptionAdmin.statuses.${value}` as TranslationKey
                                )}
                            </option>
                        ))}
                    </select>
                </label>
            </div>
            {query.isLoading ? (
                <p>{t('admin-billing.subscriptionAdmin.loading')}</p>
            ) : query.isError ? (
                <div
                    role="alert"
                    className="space-y-2"
                >
                    <p>
                        {isApiContractError(query.error)
                            ? query.error.message
                            : t('admin-billing.subscriptionAdmin.error')}
                    </p>
                    <Button onClick={() => void query.refetch()}>
                        {t('admin-billing.subscriptionAdmin.retry')}
                    </Button>
                </div>
            ) : !data || data.items.length === 0 ? (
                <p>{t('admin-billing.subscriptionAdmin.empty')}</p>
            ) : (
                <DataTable<Item>
                    columns={columns}
                    data={data.items}
                    total={data.pagination.total}
                    rowId={(row) => row.id}
                    page={page}
                    pageSize={pageSize}
                    onPageChange={(next) => onFiltersChange({ page: next })}
                    onPageSizeChange={(size) => {
                        onFiltersChange({ page: 1, pageSize: size });
                    }}
                    sort={sort}
                    onSortChange={setSort}
                    columnVisibility={columnVisibility}
                    onColumnVisibilityChange={setColumnVisibility}
                />
            )}
        </div>
    );
}
