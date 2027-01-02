/**
 * @file ConversionsPage.tsx
 * The conversions of listings into a complex or hotel (HOS-55, U13.14), by status and page, and the
 * way to start one. The filter and the page live in the address.
 */
import {
    ACCOMMODATION_CONVERSION_STATUSES,
    type AccommodationConversionStatus,
    type ConversionAdminListItem,
    PermissionEnum
} from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { type ColumnDef, flexRender, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { PageButtons } from './components/PageButtons';
import { StartConversionDialog } from './components/StartConversionDialog';
import { useConversionsQuery } from './hooks/useConversions';
import { describeReadError } from './utils/conversion-errors';

const ROOT = 'admin-pages.accommodationConversions';

/** What the list keeps in the address. */
export interface ConversionsSearch {
    readonly status?: AccommodationConversionStatus;
    readonly page?: number;
}

/** Props of {@link ConversionsPage}. */
export interface ConversionsPageProps extends ConversionsSearch {
    readonly onSearchChange: (search: ConversionsSearch) => void;
    /** Opens the conversion that was just started. */
    readonly onStarted: (id: string) => void;
}

/** Reads the filter of the list out of an address. Anything else is the first page of all. */
export function readConversionsSearch({
    status,
    page
}: Record<string, unknown>): ConversionsSearch {
    const number = Number(page);
    return {
        status: ACCOMMODATION_CONVERSION_STATUSES.find((one) => one === status),
        page: Number.isSafeInteger(number) && number > 1 ? number : undefined
    };
}

/** Body of `/pendientes/conversiones`. */
export function ConversionsPage({
    status,
    page = 1,
    onSearchChange,
    onStarted
}: ConversionsPageProps) {
    const { t, locale } = useTranslations();
    const [isStarting, setIsStarting] = useState(false);
    const { data, error, isLoading, refetch } = useConversionsQuery({ status, page });
    const readFailure = error ? describeReadError({ error, t }) : null;
    const rows = data?.items ?? [];
    const totalPages = Math.max(1, data?.pagination.totalPages ?? 1);

    const columns = useMemo<ColumnDef<ConversionAdminListItem>[]>(
        () => [
            {
                id: 'listing',
                header: t(`${ROOT}.columns.listing`),
                cell: ({ row }) => (
                    <Link
                        to={ADMIN_ROUTES.accommodationConversions.detail}
                        params={{ id: row.original.id }}
                        className="underline"
                    >
                        {row.original.targetName}
                    </Link>
                )
            },
            {
                id: 'status',
                header: t(`${ROOT}.columns.status`),
                cell: ({ row }) => t(`${ROOT}.statuses.${row.original.status}`)
            },
            {
                id: 'owner',
                header: t(`${ROOT}.columns.owner`),
                cell: ({ row }) => row.original.ownerName ?? t(`${ROOT}.noOwnerName`)
            },
            {
                id: 'listingCount',
                header: t(`${ROOT}.columns.listingCount`),
                cell: ({ row }) => row.original.listingCount
            },
            {
                id: 'kind',
                header: t(`${ROOT}.columns.kind`),
                cell: ({ row }) =>
                    [
                        t(`${ROOT}.kinds.${row.original.kind}`),
                        t(`${ROOT}.families.${row.original.targetFamily}`)
                    ].join(' · ')
            },
            {
                id: 'createdAt',
                header: t(`${ROOT}.columns.createdAt`),
                cell: ({ row }) => row.original.createdAt.toLocaleString(locale)
            }
        ],
        [t, locale]
    );
    const table = useReactTable({ data: rows, columns, getCoreRowModel: getCoreRowModel() });

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.ACCOMMODATION_CONVERT]}>
            <SidebarPageLayout
                titleKey={`${ROOT}.title`}
                actions={
                    <Button
                        type="button"
                        onClick={() => setIsStarting(true)}
                    >
                        {t(`${ROOT}.start.open`)}
                    </Button>
                }
            >
                <div className="space-y-6">
                    <p className="text-muted-foreground">{t(`${ROOT}.description`)}</p>
                    <label className="flex items-center gap-2 text-sm">
                        {t(`${ROOT}.columns.status`)}
                        <select
                            className="rounded-md border bg-background px-2 py-1"
                            value={status ?? ''}
                            onChange={({ target }) =>
                                onSearchChange({
                                    status: ACCOMMODATION_CONVERSION_STATUSES.find(
                                        (one) => one === target.value
                                    )
                                })
                            }
                        >
                            <option value="">{t(`${ROOT}.allStatuses`)}</option>
                            {ACCOMMODATION_CONVERSION_STATUSES.map((value) => (
                                <option
                                    key={value}
                                    value={value}
                                >
                                    {t(`${ROOT}.statuses.${value}`)}
                                </option>
                            ))}
                        </select>
                    </label>
                    {isLoading ? <p>{t(`${ROOT}.loading`)}</p> : null}
                    {readFailure ? (
                        <div
                            role="alert"
                            className="space-y-2 text-destructive"
                        >
                            <p>{readFailure.message}</p>
                            {readFailure.canRetry ? (
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => void refetch()}
                                >
                                    {t(`${ROOT}.retry`)}
                                </Button>
                            ) : null}
                        </div>
                    ) : null}
                    {data && rows.length === 0 ? (
                        <p className="text-muted-foreground">{t(`${ROOT}.empty`)}</p>
                    ) : null}
                    {rows.length > 0 ? (
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-sm">
                                <thead>
                                    {table.getHeaderGroups().map((group) => (
                                        <tr
                                            key={group.id}
                                            className="border-b"
                                        >
                                            {group.headers.map((header) => (
                                                <th
                                                    key={header.id}
                                                    scope="col"
                                                    className="py-2 pr-4"
                                                >
                                                    {flexRender(
                                                        header.column.columnDef.header,
                                                        header.getContext()
                                                    )}
                                                </th>
                                            ))}
                                        </tr>
                                    ))}
                                </thead>
                                <tbody>
                                    {table.getRowModel().rows.map((row) => (
                                        <tr
                                            key={row.id}
                                            className="border-b align-top"
                                        >
                                            {row.getVisibleCells().map((cell) => (
                                                <td
                                                    key={cell.id}
                                                    className="py-2 pr-4"
                                                >
                                                    {flexRender(
                                                        cell.column.columnDef.cell,
                                                        cell.getContext()
                                                    )}
                                                </td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    ) : null}
                    {totalPages > 1 || page > 1 ? (
                        <PageButtons
                            page={page}
                            totalPages={totalPages}
                            onPageChange={(next) => onSearchChange({ status, page: next })}
                        />
                    ) : null}
                </div>
                {isStarting ? (
                    <StartConversionDialog
                        onClose={() => setIsStarting(false)}
                        onStarted={onStarted}
                    />
                ) : null}
            </SidebarPageLayout>
        </RoutePermissionGuard>
    );
}
