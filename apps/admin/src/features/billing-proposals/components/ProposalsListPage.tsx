import {
    COMMERCIAL_PROPOSAL_STATUSES,
    type CommercialProposalListItem,
    type CommercialProposalStatus,
    PermissionEnum
} from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useMemo, useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { EmptyState } from '@/components/feedback/EmptyState';
import { DataTable, type DataTableColumn } from '@/components/table/DataTable';
import { useTranslations } from '@/hooks/use-translations';
import { formatCalendarShortDate } from '@/lib/format-helpers';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { type ProposalFilters, useProposalList } from '../hooks';
import {
    formatProposalInstant,
    formatProposalNumber,
    formatProposalTotal
} from '../lib/proposal-format';
import { PROPOSAL_VERTICAL_KEYS } from '../lib/proposal-vertical-labels';
import { ProposalStatusBadge } from './ProposalStatusBadge';

/** Props for {@link ProposalsListPage}. The address of the page owns the filters. */
export interface ProposalsListPageProps {
    readonly filters: ProposalFilters;
    /** Text of the search box, ahead of `filters.q` while it is being typed. */
    readonly search: string;
    readonly onSearchChange: (text: string) => void;
    readonly onFiltersChange: (next: Partial<ProposalFilters>) => void;
    readonly onClearFilters: () => void;
}

/** Commercial proposals, with their status and last email. */
export function ProposalsListPage(props: ProposalsListPageProps) {
    const { t } = useTranslations();
    return (
        <PermissionGate
            permissions={[PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]}
            fallback={<p role="alert">{t('admin-commercial-proposals.common.forbidden')}</p>}
        >
            <ProposalsList {...props} />
        </PermissionGate>
    );
}

function ProposalsList({
    filters,
    search,
    onSearchChange,
    onFiltersChange,
    onClearFilters
}: ProposalsListPageProps) {
    const { t } = useTranslations();
    const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>({});
    const query = useProposalList(filters);
    const columns = useProposalColumns();
    const hasActiveFilters = filters.status !== undefined || Boolean(filters.q);
    const items = query.data?.items ?? [];
    const total = query.data?.pagination.total ?? 0;
    const hasNoProposals =
        query.isSuccess && !query.isPlaceholderData && total === 0 && !hasActiveFilters;

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-sm">
                    <span>{t('admin-commercial-proposals.list.search')}</span>
                    <input
                        type="search"
                        className="w-72 max-w-full rounded border px-3 py-2"
                        value={search}
                        placeholder={t('admin-commercial-proposals.list.searchPlaceholder')}
                        onChange={(event) => onSearchChange(event.target.value)}
                    />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                    <span>{t('admin-commercial-proposals.list.statusFilter')}</span>
                    <select
                        className="rounded border px-3 py-2"
                        value={filters.status ?? ''}
                        onChange={(event) =>
                            onFiltersChange({
                                status: (event.target.value || undefined) as
                                    | CommercialProposalStatus
                                    | undefined,
                                page: 1
                            })
                        }
                    >
                        <option value="">{t('admin-commercial-proposals.list.allStatuses')}</option>
                        {COMMERCIAL_PROPOSAL_STATUSES.map((status) => (
                            <option
                                key={status}
                                value={status}
                            >
                                {t(`admin-commercial-proposals.status.${status}`)}
                            </option>
                        ))}
                    </select>
                </label>
            </div>
            {hasNoProposals ? (
                <EmptyState messageKey="admin-commercial-proposals.list.empty" />
            ) : (
                <DataTable
                    columns={columns}
                    data={items}
                    total={total}
                    rowId={(row) => row.id}
                    // An empty previous page says nothing about the one that is loading.
                    loading={query.isPending || (query.isPlaceholderData && items.length === 0)}
                    stale={query.isPlaceholderData}
                    error={query.isError ? query.error : undefined}
                    onRetry={() => void query.refetch()}
                    page={filters.page}
                    pageSize={filters.pageSize}
                    onPageChange={(page) => onFiltersChange({ page })}
                    onPageSizeChange={(pageSize) => onFiltersChange({ page: 1, pageSize })}
                    sort={[]}
                    onSortChange={() => undefined}
                    columnVisibility={columnVisibility}
                    onColumnVisibilityChange={setColumnVisibility}
                    hasActiveFilters={hasActiveFilters}
                    onClearFilters={onClearFilters}
                />
            )}
        </div>
    );
}

/** The columns of the list. The API always answers newest first, so none can be sorted. */
function useProposalColumns(): ReadonlyArray<DataTableColumn<CommercialProposalListItem>> {
    const { t, locale } = useTranslations();
    return useMemo(() => {
        const column = (
            id: string,
            header: string,
            render: (row: CommercialProposalListItem) => ReactNode
        ): DataTableColumn<CommercialProposalListItem> => ({
            id,
            header,
            enableSorting: false,
            cell: ({ row }) => render(row)
        });
        return [
            column('number', t('admin-commercial-proposals.list.columns.number'), (row) => (
                <Link
                    to={ADMIN_ROUTES.proposals.detail}
                    params={{ id: row.id }}
                    className="font-medium underline-offset-4 hover:underline"
                >
                    {formatProposalNumber({ number: row.number })}
                </Link>
            )),
            column('recipient', t('admin-commercial-proposals.list.columns.recipient'), (row) =>
                row.erasedAt ? (
                    <em>{t('admin-commercial-proposals.common.erasedRecipient')}</em>
                ) : (
                    <>
                        <span className="block">{row.recipientName}</span>
                        {row.recipientCompany && (
                            <span className="block text-muted-foreground">
                                {row.recipientCompany}
                            </span>
                        )}
                    </>
                )
            ),
            column('verticals', t('admin-commercial-proposals.list.columns.verticals'), (row) =>
                row.verticals.map((vertical) => t(PROPOSAL_VERTICAL_KEYS[vertical])).join(', ')
            ),
            column('total', t('admin-commercial-proposals.list.columns.total'), (row) => (
                <>
                    <span className="block whitespace-nowrap">
                        {formatProposalTotal({ amountMinor: row.amountMinor })}
                    </span>
                    <span className="block text-muted-foreground">
                        {t(`admin-commercial-proposals.cycle.${row.cycle}`)}
                    </span>
                </>
            )),
            column(
                'version',
                t('admin-commercial-proposals.list.columns.version'),
                (row) => row.versionNumber
            ),
            column('status', t('admin-commercial-proposals.list.columns.status'), (row) => (
                <span className="flex flex-wrap gap-1">
                    <ProposalStatusBadge status={row.status} />
                    {row.showsOutcome && <ProposalStatusBadge status={row.showsOutcome} />}
                </span>
            )),
            column('validUntil', t('admin-commercial-proposals.list.columns.validUntil'), (row) =>
                formatCalendarShortDate({ date: row.validUntil, locale })
            ),
            column('lastSend', t('admin-commercial-proposals.list.columns.lastSend'), (row) => (
                <>
                    <span className="block">
                        {formatProposalInstant({ date: row.lastSentAt, locale })}
                    </span>
                    {row.lastSendStatus && (
                        <span className="block text-muted-foreground">
                            {t(`admin-commercial-proposals.sendStatus.${row.lastSendStatus}`)}
                        </span>
                    )}
                </>
            )),
            column('updatedAt', t('admin-commercial-proposals.list.columns.updatedAt'), (row) =>
                formatProposalInstant({ date: row.updatedAt, locale, withTime: true })
            )
        ];
    }, [t, locale]);
}
