/**
 * Owner Promotions Management Page
 *
 * Manages special promotions offered by accommodation owners
 */

import { AddIcon } from '@repo/icons';
import {
    type EntityRef as EntityRefValue,
    LifecycleStatusEnum,
    OwnerPromotionDiscountTypeEnum,
    PermissionEnum
} from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { EntityRef, EntityRefText } from '@/components/entity-ref/EntityRef';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import {
    BadgeColor,
    ColumnType,
    DataTable,
    type DataTableColumn
} from '@/components/table/DataTable';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PromotionDetailDialog } from '@/features/owner-promotions/components/PromotionDetailDialog';
import { PromotionFormDialog } from '@/features/owner-promotions/components/PromotionFormDialog';
import { DISCOUNT_TYPE_LABEL_KEYS } from '@/features/owner-promotions/discount-type-labels';
import {
    useDeleteOwnerPromotionMutation,
    useOwnerPromotionsQuery,
    useUpdatePromotionLifecycleMutation
} from '@/features/owner-promotions/hooks';
import type { OwnerPromotion } from '@/features/owner-promotions/types';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { formatCalendarShortDate } from '@/lib/format-helpers';
import { menuTitle } from '@/lib/nav/menu-labels';

// HOS-1352: transitional until V3 (HOS-1357), see PR — removed CREATE_PROMOTIONS entitlement gate.

/** The owner of a promotion. The list says whether the account lives, not the name of a closed one. */
function ownerRefOf(promotion: OwnerPromotion): EntityRefValue {
    const exists = promotion.ownerExists ?? Boolean(promotion.ownerName);
    return {
        type: 'user',
        id: promotion.ownerId,
        name: (exists && promotion.ownerName) || null,
        context: [],
        status: exists ? 'ok' : 'deleted'
    };
}

/** The listing of a promotion, or `null` when it names none. */
function listingRefOf(promotion: OwnerPromotion): EntityRefValue | null {
    if (!promotion.entityId) return null;
    return {
        type: promotion.entityType,
        id: promotion.entityId,
        name: promotion.entityName || null,
        context: [],
        status: promotion.entityName ? 'ok' : 'deleted'
    };
}

export const Route = createFileRoute('/_authed/clientes/promociones')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.OWNER_PROMOTION_VIEW),
    component: BillingOwnerPromotionsPage
});

const DISCOUNT_TYPE_BADGE_COLORS = {
    [OwnerPromotionDiscountTypeEnum.PERCENTAGE]: BadgeColor.BLUE,
    [OwnerPromotionDiscountTypeEnum.FIXED]: BadgeColor.GREEN,
    [OwnerPromotionDiscountTypeEnum.FREE_NIGHT]: BadgeColor.PURPLE,
    [OwnerPromotionDiscountTypeEnum.SPECIAL_OFFER]: BadgeColor.ORANGE
} as const;

function BillingOwnerPromotionsPage() {
    const { t } = useTranslations();
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    // `status` is the admin list's name for the lifecycle filter (HOS-3247).
    const [filters, setFilters] = useState<{
        status?: LifecycleStatusEnum;
        discountType?: string;
    }>({});
    const [selectedPromotion, setSelectedPromotion] = useState<OwnerPromotion | null>(null);
    const [createDialogOpen, setCreateDialogOpen] = useState(false);
    const [editDialogOpen, setEditDialogOpen] = useState(false);
    const [detailDialogOpen, setDetailDialogOpen] = useState(false);
    // Promotion pending a delete confirmation. Kept separate from
    // `selectedPromotion` (shared by the edit/detail dialogs) so a delete
    // request can't be clobbered by an edit/view click on another row.
    const [promotionToDelete, setPromotionToDelete] = useState<OwnerPromotion | null>(null);

    const { data, isLoading, error, refetch } = useOwnerPromotionsQuery({
        page,
        pageSize,
        ...filters
    });

    const updateLifecycleMutation = useUpdatePromotionLifecycleMutation();
    const deleteMutation = useDeleteOwnerPromotionMutation();

    const handleLifecycleChange = (
        promotion: OwnerPromotion,
        lifecycleState: LifecycleStatusEnum
    ) => {
        updateLifecycleMutation.mutate({
            id: promotion.id,
            lifecycleState
        });
    };

    const handleEdit = (promotion: OwnerPromotion) => {
        setSelectedPromotion(promotion);
        setEditDialogOpen(true);
    };

    const handleDelete = (promotion: OwnerPromotion) => {
        setPromotionToDelete(promotion);
    };

    const confirmDeletePromotion = () => {
        if (!promotionToDelete) return;
        deleteMutation.mutate(promotionToDelete.id);
        setPromotionToDelete(null);
    };

    const handleViewDetails = (promotion: OwnerPromotion) => {
        setSelectedPromotion(promotion);
        setDetailDialogOpen(true);
    };

    const columns: DataTableColumn<OwnerPromotion>[] = [
        {
            id: 'title',
            header: t('admin-billing.ownerPromotions.columns.title'),
            accessorKey: 'title',
            enableSorting: true,
            columnType: ColumnType.STRING
        },
        {
            id: 'ownerId',
            header: t('admin-billing.ownerPromotions.columns.owner'),
            accessorKey: 'ownerId',
            cell: ({ row }) => <EntityRef entity={ownerRefOf(row)} />,
            enableSorting: false,
            columnType: ColumnType.STRING
        },
        {
            id: 'entityId',
            header: t('admin-billing.ownerPromotions.columns.accommodation'),
            accessorKey: 'entityId',
            cell: ({ row }) => {
                const listing = listingRefOf(row);
                if (listing) return <EntityRef entity={listing} />;
                // Only accommodation promotions can legally have no target ID.
                return row.entityType === 'accommodation'
                    ? t('admin-billing.ownerPromotions.form.allAccommodations')
                    : '—';
            },
            enableSorting: false,
            columnType: ColumnType.STRING
        },
        {
            id: 'discountType',
            header: t('admin-billing.ownerPromotions.columns.type'),
            accessorKey: 'discountType',
            enableSorting: true,
            columnType: ColumnType.BADGE,
            badgeOptions: Object.values(OwnerPromotionDiscountTypeEnum).map((value) => ({
                value,
                label: t(DISCOUNT_TYPE_LABEL_KEYS[value]),
                color: DISCOUNT_TYPE_BADGE_COLORS[value]
            }))
        },
        {
            id: 'discountValue',
            header: t('admin-billing.ownerPromotions.columns.value'),
            accessorKey: 'discountValue',
            enableSorting: true,
            columnType: ColumnType.NUMBER
        },
        {
            id: 'status',
            header: t('admin-billing.ownerPromotions.columns.status'),
            accessorKey: 'lifecycleState',
            enableSorting: true,
            cell: ({ row }) => (
                <Badge
                    variant={
                        row.lifecycleState === 'ACTIVE'
                            ? 'success'
                            : row.lifecycleState === 'DRAFT'
                              ? 'secondary'
                              : 'outline'
                    }
                >
                    {row.lifecycleState === 'ACTIVE'
                        ? t('admin-billing.ownerPromotions.statusActive')
                        : row.lifecycleState === 'DRAFT'
                          ? t('admin-billing.ownerPromotions.statusDraft')
                          : row.lifecycleState === 'INACTIVE'
                            ? t('admin-entities.states.lifecycle.inactive')
                            : t('admin-billing.ownerPromotions.statusArchived')}
                </Badge>
            )
        },
        {
            id: 'validFrom',
            header: t('admin-billing.ownerPromotions.columns.validFrom'),
            accessorKey: 'validFrom',
            enableSorting: true,
            // Calendar date: PromotionFormDialog writes it from a bare
            // <input type="date">, which pins it to UTC midnight. ColumnType.DATE
            // renders in the reader's local timezone, so at UTC-3 it would show
            // the day before — use the UTC-pinned helper instead.
            cell: ({ row }) => <span>{formatCalendarShortDate({ date: row.validFrom })}</span>
        },
        {
            id: 'validUntil',
            header: t('admin-billing.ownerPromotions.columns.validUntil'),
            accessorKey: 'validUntil',
            enableSorting: true,
            cell: ({ row }) => (
                <span>
                    {row.validUntil ? formatCalendarShortDate({ date: row.validUntil }) : '—'}
                </span>
            )
        },
        {
            id: 'redemptions',
            header: t('admin-billing.ownerPromotions.columns.usage'),
            enableSorting: false,
            cell: ({ row }) => (
                <span className="text-sm">
                    {row.currentRedemptions} / {row.maxRedemptions || '\u221E'}
                </span>
            )
        },
        {
            id: 'actions',
            header: t('admin-billing.ownerPromotions.columns.actions'),
            enableSorting: false,
            enableHiding: false,
            cell: ({ row }) => (
                <div className="flex gap-2">
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleViewDetails(row)}
                    >
                        {t('admin-billing.ownerPromotions.actions.view')}
                    </Button>
                    <select
                        aria-label={t('admin-billing.ownerPromotions.actions.changeLifecycle')}
                        className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                        value={row.lifecycleState}
                        onChange={(e) =>
                            handleLifecycleChange(row, e.target.value as LifecycleStatusEnum)
                        }
                        disabled={updateLifecycleMutation.isPending}
                    >
                        <option value={LifecycleStatusEnum.DRAFT}>
                            {t('admin-billing.ownerPromotions.statusDraft')}
                        </option>
                        <option value={LifecycleStatusEnum.ACTIVE}>
                            {t('admin-billing.ownerPromotions.statusActive')}
                        </option>
                        {row.lifecycleState === LifecycleStatusEnum.INACTIVE && (
                            <option value={LifecycleStatusEnum.INACTIVE}>
                                {t('admin-entities.states.lifecycle.inactive')}
                            </option>
                        )}
                        <option value={LifecycleStatusEnum.ARCHIVED}>
                            {t('admin-billing.ownerPromotions.statusArchived')}
                        </option>
                    </select>
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleEdit(row)}
                    >
                        {t('admin-billing.ownerPromotions.actions.edit')}
                    </Button>
                    <Button
                        variant="destructive"
                        size="sm"
                        onClick={() => handleDelete(row)}
                        disabled={deleteMutation.isPending}
                    >
                        {t('admin-billing.ownerPromotions.actions.delete')}
                    </Button>
                </div>
            )
        }
    ];

    const promotions = (data?.items as OwnerPromotion[] | undefined) ?? [];
    const total = (data?.pagination?.total as number | undefined) ?? 0;

    return (
        <SidebarPageLayout>
            <div className="space-y-6">
                {/* Page header */}
                <div>
                    <h1 className="mb-2 font-bold text-2xl">
                        {menuTitle({ route: '/clientes/promociones' })}
                    </h1>
                    <p className="text-muted-foreground">
                        {t('admin-billing.ownerPromotions.description')}
                    </p>
                </div>

                {/* Filters and actions */}
                <div className="flex items-center justify-between gap-4">
                    <div className="flex gap-2">
                        <select
                            aria-label={t('admin-billing.ownerPromotions.filters.allStatuses')}
                            className="rounded-md border px-3 py-2 text-sm"
                            value={filters.status ?? 'all'}
                            onChange={(e) =>
                                setFilters((prev) => ({
                                    ...prev,
                                    status:
                                        e.target.value === 'all'
                                            ? undefined
                                            : (e.target.value as LifecycleStatusEnum)
                                }))
                            }
                        >
                            <option value="all">
                                {t('admin-billing.ownerPromotions.filters.allStatuses')}
                            </option>
                            <option value={LifecycleStatusEnum.DRAFT}>
                                {t('admin-billing.ownerPromotions.statusDraft')}
                            </option>
                            <option value={LifecycleStatusEnum.ACTIVE}>
                                {t('admin-billing.ownerPromotions.statusActive')}
                            </option>
                            <option value={LifecycleStatusEnum.ARCHIVED}>
                                {t('admin-billing.ownerPromotions.statusArchived')}
                            </option>
                        </select>

                        <select
                            aria-label={t('admin-billing.ownerPromotions.filters.allTypes')}
                            className="rounded-md border px-3 py-2 text-sm"
                            value={filters.discountType || 'all'}
                            onChange={(e) =>
                                setFilters((prev) => ({
                                    ...prev,
                                    discountType:
                                        e.target.value === 'all' ? undefined : e.target.value
                                }))
                            }
                        >
                            <option value="all">
                                {t('admin-billing.ownerPromotions.filters.allTypes')}
                            </option>
                            {Object.values(OwnerPromotionDiscountTypeEnum).map((value) => (
                                <option
                                    key={value}
                                    value={value}
                                >
                                    {t(DISCOUNT_TYPE_LABEL_KEYS[value])}
                                </option>
                            ))}
                        </select>
                    </div>

                    {/* HOS-1416: the PlanEntitlementGate/PlanLimitGate wrapper
                        (CREATE_PROMOTIONS entitlement + MAX_ACTIVE_PROMOTIONS
                        limit) was removed with the legacy billing surface. */}
                    <Button onClick={() => setCreateDialogOpen(true)}>
                        <AddIcon className="mr-2 h-4 w-4" />
                        {t('admin-billing.ownerPromotions.createButton')}
                    </Button>
                </div>

                {/* Table */}
                <DataTable
                    columns={columns}
                    data={promotions}
                    total={total}
                    rowId={(row) => row.id}
                    loading={isLoading}
                    error={error ?? undefined}
                    onRetry={() => void refetch()}
                    page={page}
                    pageSize={pageSize}
                    onPageChange={setPage}
                    onPageSizeChange={setPageSize}
                    columnVisibility={{}}
                    onColumnVisibilityChange={() => {}}
                />

                {/* Dialogs */}
                <PromotionFormDialog
                    open={createDialogOpen}
                    onOpenChange={setCreateDialogOpen}
                    promotion={null}
                    mode="create"
                />

                <PromotionFormDialog
                    open={editDialogOpen}
                    onOpenChange={setEditDialogOpen}
                    promotion={selectedPromotion}
                    mode="edit"
                />

                <PromotionDetailDialog
                    open={detailDialogOpen}
                    onOpenChange={setDetailDialogOpen}
                    promotion={selectedPromotion}
                />

                <AlertDialog
                    open={promotionToDelete != null}
                    onOpenChange={(open) => {
                        if (!open) setPromotionToDelete(null);
                    }}
                >
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>
                                {t('admin-billing.ownerPromotions.actions.delete')}
                            </AlertDialogTitle>
                            <AlertDialogDescription>
                                {t('admin-billing.ownerPromotions.confirmDelete')}{' '}
                                <strong>{promotionToDelete?.title}</strong>
                                {promotionToDelete ? (
                                    <span className="mt-2 block">
                                        {t('admin-billing.ownerPromotions.confirmDeleteOwner')}{' '}
                                        <EntityRefText entity={ownerRefOf(promotionToDelete)} />
                                    </span>
                                ) : null}
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel onClick={() => setPromotionToDelete(null)}>
                                {t('admin-billing.common.cancel')}
                            </AlertDialogCancel>
                            <AlertDialogAction
                                onClick={confirmDeletePromotion}
                                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            >
                                {t('admin-billing.ownerPromotions.actions.delete')}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            </div>
        </SidebarPageLayout>
    );
}
