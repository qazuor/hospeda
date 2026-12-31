/**
 * @file GroupRecipientsTable.tsx
 * @description The people of a direct email to a group with their result, page by page and
 * filtered by result (HOS-3843). The filter and the page live in the URL.
 */

import type { DirectEmailGroupRecipient, DirectEmailGroupRecipientStatus } from '@repo/schemas';
import { useEffect, useMemo, useState } from 'react';
import { DataTable, type DataTableColumn } from '@/components/table/DataTable';
import { useGroupRecipients } from '@/hooks/direct-email/use-direct-email-group';
import { useTranslations } from '@/hooks/use-translations';
import { formatDateWithTime } from '@/lib/format-helpers';
import {
    type DirectEmailDetailSearch,
    GROUP_RECIPIENTS_PAGE_SIZE,
    GROUP_RESULTS
} from './group-send';
import { GroupResultBadge } from './RecipientStatusBadge';

/** Props for GroupRecipientsTable. */
export interface GroupRecipientsTableProps {
    readonly messageId: string;
    readonly search: DirectEmailDetailSearch;
    /** Merges into the URL. `replace` corrects it without a new step in the browser history. */
    readonly onSearchChange: (
        next: DirectEmailDetailSearch,
        options?: { readonly replace: boolean }
    ) => void;
}

/**
 * Table of the people of a group send.
 *
 * @param props - GroupRecipientsTableProps
 */
export function GroupRecipientsTable({
    messageId,
    search,
    onSearchChange
}: GroupRecipientsTableProps) {
    const { t } = useTranslations();
    const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>({});
    const { resultado, page = 1, pageSize = GROUP_RECIPIENTS_PAGE_SIZE } = search;
    const { data, isPending, isPlaceholderData, error, refetch } = useGroupRecipients({
        messageId,
        filters: { page, pageSize, status: resultado }
    });

    // People leave a filtered result while the send runs, so the open page can run out.
    const lastPage = Math.max(data?.pagination.totalPages ?? 1, 1);
    const isPastTheEnd = data !== undefined && !isPlaceholderData && page > lastPage;
    useEffect(() => {
        if (isPastTheEnd) onSearchChange({ page: lastPage }, { replace: true });
    }, [isPastTheEnd, lastPage, onSearchChange]);

    const columns = useMemo<ReadonlyArray<DataTableColumn<DirectEmailGroupRecipient>>>(
        () => [
            {
                id: 'email',
                header: t('admin-direct-email.detail.colEmail'),
                cell: ({ row }) => row.email
            },
            {
                id: 'status',
                header: t('admin-direct-email.detail.colStatus'),
                cell: ({ row }) => <GroupResultBadge result={row.status} />
            },
            {
                id: 'sentAt',
                header: t('admin-direct-email.detail.colSentAt'),
                cell: ({ row }) => formatDateWithTime({ date: row.sentAt })
            },
            {
                id: 'deliveredAt',
                header: t('admin-direct-email.detail.colDeliveredAt'),
                cell: ({ row }) => formatDateWithTime({ date: row.deliveredAt })
            },
            {
                id: 'openedAt',
                header: t('admin-direct-email.detail.colOpenedAt'),
                cell: ({ row }) => formatDateWithTime({ date: row.openedAt })
            },
            {
                id: 'detail',
                header: t('admin-direct-email.detail.colError'),
                cell: ({ row }) =>
                    row.status === 'uncertain'
                        ? t('admin-direct-email.group.uncertainDetail')
                        : (row.errorMessage ?? '')
            }
        ],
        [t]
    );

    return (
        <section className="space-y-3">
            <h3 className="font-medium text-lg">{t('admin-direct-email.group.peopleTitle')}</h3>
            <label className="flex w-fit items-center gap-3 text-sm">
                <span className="text-muted-foreground">
                    {t('admin-direct-email.group.resultFilter')}
                </span>
                <select
                    className="rounded-md border bg-background px-3 py-1.5"
                    value={resultado ?? ''}
                    onChange={(event) =>
                        onSearchChange({
                            resultado: (event.target.value || undefined) as
                                | DirectEmailGroupRecipientStatus
                                | undefined,
                            page: undefined
                        })
                    }
                >
                    <option value="">{t('admin-direct-email.group.resultAll')}</option>
                    {GROUP_RESULTS.map((result) => (
                        <option
                            key={result}
                            value={result}
                        >
                            {t(`admin-direct-email.group.result.${result}` as const)}
                        </option>
                    ))}
                </select>
            </label>
            <DataTable
                columns={columns}
                data={data?.items ?? []}
                total={data?.pagination.total ?? 0}
                rowId={(row) => row.id}
                loading={isPending || isPastTheEnd}
                stale={isPlaceholderData}
                error={error}
                onRetry={() => void refetch()}
                page={page}
                pageSize={pageSize}
                onPageChange={(next) => onSearchChange({ page: next })}
                onPageSizeChange={(size) => onSearchChange({ pageSize: size, page: undefined })}
                columnVisibility={columnVisibility}
                onColumnVisibilityChange={setColumnVisibility}
                hasActiveFilters={resultado !== undefined}
                onClearFilters={() => onSearchChange({ resultado: undefined, page: undefined })}
            />
        </section>
    );
}
