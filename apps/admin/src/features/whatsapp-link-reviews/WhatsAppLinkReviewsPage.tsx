/**
 * @file WhatsAppLinkReviewsPage.tsx
 * Admin queue of WhatsApp link review requests (HOS-2939): someone tried to link
 * a number that another account already holds and asked, from the bot, to free
 * it. The admin revokes the old link or rejects the request, always with a
 * reason. PENDING by default; a row opens its detail below the table.
 */

import {
    PermissionEnum,
    WHATSAPP_LINK_REVIEW_STATUS_VALUES,
    type WhatsAppLinkReviewListItem,
    type WhatsAppLinkReviewStatus
} from '@repo/schemas';
import { type ColumnDef, flexRender, getCoreRowModel, useReactTable } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { LinkReviewDetailPanel } from './components/LinkReviewDetailPanel';
import { LinkReviewReasonDialog } from './components/LinkReviewReasonDialog';
import { NoticePendingBadge } from './components/NoticePendingBadge';
import { StatusBadge } from './components/StatusBadge';
import {
    LINK_REVIEW_NOT_PENDING_CODE,
    readWhatsAppLinkReviewError,
    useResolveWhatsAppLinkReviewMutation,
    useWhatsAppLinkReviewQuery,
    useWhatsAppLinkReviewsQuery,
    type WhatsAppLinkReviewResolution
} from './hooks';

const PAGE_SIZE = 20;
const CONFLICT_STATUS = 409;
const KEY = 'admin-pages.whatsappLinkReviews';

/**
 * Page body: status filter, table, pagination, the selected review's detail and
 * the revoke / reject dialogs.
 */
export function WhatsAppLinkReviewsPage() {
    const { t, locale } = useTranslations();
    const { addToast } = useToast();
    const [status, setStatus] = useState<WhatsAppLinkReviewStatus>('PENDING');
    const [page, setPage] = useState(1);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [resolution, setResolution] = useState<WhatsAppLinkReviewResolution | null>(null);
    const resolve = useResolveWhatsAppLinkReviewMutation();
    const { data, isLoading, isError } = useWhatsAppLinkReviewsQuery({
        status,
        page,
        pageSize: PAGE_SIZE
    });
    const detailQuery = useWhatsAppLinkReviewQuery({ id: selectedId });
    const rows = data?.items ?? [];
    const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));

    const columns = useMemo<ColumnDef<WhatsAppLinkReviewListItem>[]>(
        () => [
            {
                id: 'phone',
                header: t(`${KEY}.columns.phone`),
                cell: ({ row }) => <span className="font-mono">{row.original.phoneE164}</span>
            },
            {
                id: 'status',
                header: t(`${KEY}.columns.status`),
                cell: ({ row }) => (
                    <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={row.original.status} />
                        {row.original.whatsappNoticePending && <NoticePendingBadge />}
                    </div>
                )
            },
            {
                id: 'requestedAt',
                header: t(`${KEY}.columns.requestedAt`),
                cell: ({ row }) =>
                    new Date(row.original.requestedAt).toLocaleString(locale, { hourCycle: 'h23' })
            },
            {
                id: 'actions',
                header: t(`${KEY}.columns.actions`),
                cell: ({ row }) => (
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setSelectedId(row.original.id)}
                    >
                        {t(`${KEY}.viewDetail`)}
                    </Button>
                )
            }
        ],
        [t, locale]
    );
    const table = useReactTable({ data: rows, columns, getCoreRowModel: getCoreRowModel() });

    const closeDialog = () => {
        setResolution(null);
    };

    const submit = async ({ reason }: { readonly reason: string }) => {
        if (!selectedId || !resolution) return;
        await resolve.mutateAsync({ id: selectedId, resolution, reason });
        addToast({
            variant: 'success',
            message: t(resolution === 'revoke' ? `${KEY}.revoked` : `${KEY}.rejected`)
        });
        closeDialog();
    };

    const onSaveError = ({ error }: { readonly error: unknown }) => {
        const info = readWhatsAppLinkReviewError(error);
        if (info.status !== CONFLICT_STATUS && info.code !== LINK_REVIEW_NOT_PENDING_CODE) return;

        const message = t(`${KEY}.conflict.notPending`);
        addToast({ variant: 'error', message });
        closeDialog();
        return message;
    };

    const dialogKey = resolution === 'reject' ? 'rejectDialog' : 'revokeDialog';
    const affectedAccount =
        resolution === 'revoke'
            ? detailQuery.data?.activeLink?.account
            : detailQuery.data?.requesterAccount;
    const dialogSubject = [detailQuery.data?.phoneE164, affectedAccount?.email]
        .filter(Boolean)
        .join(' · ');

    return (
        <RoutePermissionGuard permissions={[PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE]}>
            <SidebarPageLayout titleKey="admin-pages.whatsappLinkReviews.title">
                <div className="space-y-6">
                    <p className="text-muted-foreground">{t(`${KEY}.description`)}</p>
                    <label className="flex items-center gap-2 text-sm">
                        {t(`${KEY}.filters.status`)}
                        <select
                            className="rounded-md border bg-background px-2 py-1"
                            value={status}
                            onChange={(event) => {
                                setStatus(event.target.value as WhatsAppLinkReviewStatus);
                                setPage(1);
                                setSelectedId(null);
                            }}
                        >
                            {WHATSAPP_LINK_REVIEW_STATUS_VALUES.map((value) => (
                                <option
                                    key={value}
                                    value={value}
                                >
                                    {t(`${KEY}.filters.${value}`)}
                                </option>
                            ))}
                        </select>
                    </label>
                    {isLoading && <p className="text-muted-foreground">{t(`${KEY}.loading`)}</p>}
                    {isError && (
                        <p
                            role="alert"
                            className="text-destructive"
                        >
                            {t(`${KEY}.loadError`)}
                        </p>
                    )}
                    {data && rows.length === 0 && (
                        <p className="text-muted-foreground">{t(`${KEY}.empty`)}</p>
                    )}
                    {rows.length > 0 && (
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
                    )}
                    {totalPages > 1 && (
                        <div className="flex items-center gap-2">
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={page <= 1}
                                onClick={() => setPage((p) => p - 1)}
                            >
                                {t(`${KEY}.previous`)}
                            </Button>
                            <span className="text-sm">
                                {page} / {totalPages}
                            </span>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={page >= totalPages}
                                onClick={() => setPage((p) => p + 1)}
                            >
                                {t(`${KEY}.next`)}
                            </Button>
                        </div>
                    )}
                    {selectedId && detailQuery.isLoading && (
                        <p className="text-muted-foreground">{t(`${KEY}.loading`)}</p>
                    )}
                    {selectedId && detailQuery.isError && (
                        <p
                            role="alert"
                            className="text-destructive"
                        >
                            {t(`${KEY}.detailError`)}
                        </p>
                    )}
                    {selectedId && detailQuery.data && (
                        <LinkReviewDetailPanel
                            detail={detailQuery.data}
                            onRevoke={() => setResolution('revoke')}
                            onReject={() => setResolution('reject')}
                            onClose={() => setSelectedId(null)}
                        />
                    )}
                </div>
                <LinkReviewReasonDialog
                    open={resolution !== null}
                    onOpenChange={(next) => {
                        if (!next) closeDialog();
                    }}
                    title={t(`${KEY}.${dialogKey}.title`)}
                    description={[t(`${KEY}.${dialogKey}.description`), dialogSubject]
                        .filter(Boolean)
                        .join(' ')}
                    reasonLabel={t(`${KEY}.${dialogKey}.reasonLabel`)}
                    confirmLabel={t(`${KEY}.${dialogKey}.confirm`)}
                    cancelLabel={t(`${KEY}.${dialogKey}.cancel`)}
                    destructive={resolution === 'revoke'}
                    onSubmit={submit}
                    onSaveError={onSaveError}
                />
            </SidebarPageLayout>
        </RoutePermissionGuard>
    );
}
