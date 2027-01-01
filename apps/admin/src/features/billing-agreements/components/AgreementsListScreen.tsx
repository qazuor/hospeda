import {
    type AdminAgreementListResponse,
    AdminAgreementListResponseSchema,
    PermissionEnum
} from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useMemo, useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/table/DataTable';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { type AgreementFilters, useAgreements } from '../hooks/useAgreements';
import { agreementErrorMessage } from '../lib/agreement-error-message';
import { formatAgreementAmount, subscriptionStatusKey } from '../lib/agreement-format';
import { AgreementStatusBadges } from './AgreementStatusBadges';

type Item = AdminAgreementListResponse['items'][number];
const statuses = AdminAgreementListResponseSchema.shape.items.element.shape.status.options;

/** URL-owned pagination and filters, with a separate debounced search draft. */
export interface AgreementsListScreenProps {
    readonly filters: AgreementFilters;
    readonly search: string;
    readonly onSearchChange: (text: string) => void;
    readonly onFiltersChange: (next: Partial<AgreementFilters>) => void;
    readonly onClearFilters: () => void;
}

/** Staff agreement list; the gate prevents reads when the permission is missing. */
export function AgreementsListScreen(props: AgreementsListScreenProps) {
    return (
        <PermissionGate permissions={[PermissionEnum.BILLING_MANAGE_AGREEMENTS]}>
            <AgreementsList {...props} />
        </PermissionGate>
    );
}

function AgreementsList({
    filters,
    search,
    onSearchChange,
    onFiltersChange,
    onClearFilters
}: AgreementsListScreenProps) {
    const { t } = useTranslations();
    const query = useAgreements(filters);
    const columns = useAgreementColumns();
    const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>({});
    const hasActiveFilters = filters.status !== undefined || Boolean(filters.q);
    const total = query.data?.pagination.total ?? 0;

    return (
        <div className="space-y-4">
            <Button asChild>
                <Link to={ADMIN_ROUTES.agreements.create}>
                    {t('admin-billing.agreements.list.newAgreement')}
                </Link>
            </Button>
            <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-sm">
                    <span>{t('admin-billing.agreements.list.search')}</span>
                    <input
                        type="search"
                        className="w-72 max-w-full rounded border px-3 py-2"
                        value={search}
                        placeholder={t('admin-billing.agreements.list.searchPlaceholder')}
                        onChange={(event) => onSearchChange(event.target.value)}
                    />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                    <span>{t('admin-billing.agreements.list.status')}</span>
                    <select
                        className="rounded border px-3 py-2"
                        value={filters.status ?? ''}
                        onChange={(event) =>
                            onFiltersChange({
                                status: (event.target.value || undefined) as
                                    | Item['status']
                                    | undefined,
                                page: 1
                            })
                        }
                    >
                        <option value="">{t('admin-billing.agreements.list.allStatuses')}</option>
                        {statuses.map((status) => (
                            <option
                                key={status}
                                value={status}
                            >
                                {t(`admin-billing.agreements.status.${status}`)}
                            </option>
                        ))}
                    </select>
                </label>
            </div>
            {query.isError ? (
                <div
                    role="alert"
                    className="space-y-2"
                >
                    <p>{agreementErrorMessage({ error: query.error, t })}</p>
                    <Button
                        variant="outline"
                        onClick={() => void query.refetch()}
                    >
                        {t('admin-billing.agreements.settings.retry')}
                    </Button>
                </div>
            ) : query.isSuccess && total === 0 && !hasActiveFilters ? (
                <EmptyState messageKey="admin-billing.agreements.list.empty" />
            ) : (
                <DataTable
                    columns={columns}
                    data={query.data?.items ?? []}
                    total={total}
                    rowId={(row) => row.agreementId}
                    loading={query.isPending}
                    page={filters.page ?? 1}
                    pageSize={filters.pageSize ?? 20}
                    onPageChange={(page) => onFiltersChange({ page })}
                    onPageSizeChange={(pageSize) => onFiltersChange({ page: 1, pageSize })}
                    columnVisibility={columnVisibility}
                    onColumnVisibilityChange={setColumnVisibility}
                    hasActiveFilters={hasActiveFilters}
                    onClearFilters={onClearFilters}
                />
            )}
        </div>
    );
}

function useAgreementColumns(): ReadonlyArray<DataTableColumn<Item>> {
    const { t } = useTranslations();
    return useMemo(() => {
        const column = (
            id: keyof typeof labels,
            render: (row: Item) => ReactNode
        ): DataTableColumn<Item> => ({
            id,
            header: t(labels[id]),
            enableSorting: false,
            cell: ({ row }) => render(row)
        });
        const labels = {
            tradeName: 'admin-billing.agreements.list.columns.tradeName',
            customer: 'admin-billing.agreements.list.columns.customer',
            status: 'admin-billing.agreements.list.columns.status',
            paymentMethod: 'admin-billing.agreements.list.columns.paymentMethod',
            amount: 'admin-billing.agreements.list.columns.amount',
            cycle: 'admin-billing.agreements.list.columns.cycle',
            verticals: 'admin-billing.agreements.list.columns.verticals',
            payerStatus: 'admin-billing.agreements.list.columns.payerStatus'
        } as const;
        return [
            column('tradeName', (row) => (
                <Link
                    to={ADMIN_ROUTES.agreements.detail}
                    params={{ agreementId: row.agreementId }}
                    className="text-primary underline"
                >
                    {row.tradeName}
                </Link>
            )),
            column('customer', (row) => (
                <>
                    <span className="block">{row.customer.displayName}</span>
                    <span className="block text-muted-foreground">{row.customer.email}</span>
                </>
            )),
            column('status', (row) => <AgreementStatusBadges status={row.status} />),
            column('paymentMethod', (row) =>
                t(`admin-billing.agreements.paymentMethod.${row.currentVersion.paymentMethod}`)
            ),
            column('amount', (row) =>
                formatAgreementAmount({ amountMinor: row.currentVersion.amountMinor })
            ),
            column('cycle', (row) =>
                t(`admin-billing.subscriptionAdmin.cycles.${row.currentVersion.cycle}`)
            ),
            column('verticals', (row) =>
                row.currentVersion.verticals
                    .map((vertical) => t(`admin-billing.subscriptionAdmin.verticals.${vertical}`))
                    .join(', ')
            ),
            column('payerStatus', (row) =>
                row.payerStatus === null
                    ? t('admin-billing.agreements.list.noPayer')
                    : row.currentVersion.paymentMethod === 'MANUAL' &&
                        row.payerStatus === 'GRACE_PERIOD'
                      ? t('admin-billing.agreements.list.openInstallment')
                      : t(subscriptionStatusKey({ status: row.payerStatus }))
            )
        ];
    }, [t]);
}
