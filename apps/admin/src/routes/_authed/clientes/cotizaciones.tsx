/**
 * Exchange Rates Management Page
 *
 * Manages currency exchange rates with manual overrides, fetch configuration,
 * and historical data viewing. Provides three tabs for current rates, history,
 * and configuration management.
 */

import type { TranslationKey } from '@repo/i18n';
import { AddIcon, RefreshIcon, SettingsIcon } from '@repo/icons';
import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { DataTable } from '@/components/table/DataTable';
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
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type {
    ExchangeRateConfig,
    ExchangeRateConfigUpdateInput,
    ExchangeRateCreateInput
} from '@/features/exchange-rates';
import {
    FetchConfigForm,
    getExchangeRateColumns,
    ManualOverrideDialog,
    RateHistoryView,
    useCreateManualOverrideMutation,
    useDeleteManualOverrideMutation,
    useExchangeRateConfigQuery,
    useExchangeRatesQuery,
    useTriggerFetchNowMutation,
    useUpdateConfigMutation
} from '@/features/exchange-rates';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { menuTitle } from '@/lib/nav/menu-labels';

export const Route = createFileRoute('/_authed/clientes/cotizaciones')({
    beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.EXCHANGE_RATE_VIEW),
    component: ExchangeRatesPage
});

type TabId = 'current' | 'history' | 'config';

function ExchangeRatesPage() {
    const { addToast } = useToast();
    const { t, tPlural } = useTranslations();
    const [activeTab, setActiveTab] = useState<TabId>('current');
    const [overrideDialogOpen, setOverrideDialogOpen] = useState(false);
    // Manual-override id pending a delete confirmation.
    const [overrideToDelete, setOverrideToDelete] = useState<string | null>(null);

    // Queries
    const [pagination, setPagination] = useState({ page: 1, pageSize: 50 });
    const {
        data: rates,
        isLoading: isLoadingRates,
        error,
        refetch
    } = useExchangeRatesQuery(pagination);
    const { data: configData } = useExchangeRateConfigQuery();

    // Mutations
    const createOverrideMutation = useCreateManualOverrideMutation();
    const deleteOverrideMutation = useDeleteManualOverrideMutation();
    const triggerFetchMutation = useTriggerFetchNowMutation();
    const updateConfigMutation = useUpdateConfigMutation();

    const handleSubmitOverride = async (payload: ExchangeRateCreateInput) => {
        await createOverrideMutation.mutateAsync(payload);
    };

    const handleDelete = (id: string) => {
        setOverrideToDelete(id);
    };

    const confirmDeleteOverride = () => {
        if (!overrideToDelete) return;
        deleteOverrideMutation.mutate(overrideToDelete);
        setOverrideToDelete(null);
    };

    const handleFetchNow = async () => {
        try {
            const result = await triggerFetchMutation.mutateAsync();
            addToast({
                title: t('admin-pages.exchangeRates.fetchSuccess'),
                message: tPlural('admin-pages.exchangeRates.fetchSuccessMsg', result.totalStored),
                variant: 'success'
            });
        } catch {
            addToast({
                title: t('admin-pages.exchangeRates.errorTitle'),
                message: t('admin-pages.exchangeRates.fetchError'),
                variant: 'error'
            });
        }
    };

    const handleUpdateConfig = async (payload: ExchangeRateConfigUpdateInput) => {
        await updateConfigMutation.mutateAsync(payload);
    };

    const columns = getExchangeRateColumns({
        onDelete: handleDelete,
        isDeleting: deleteOverrideMutation.isPending,
        t: t as (key: string) => string,
        tPlural: tPlural as (key: string, count: number) => string
    });

    const ratesList = rates?.items ?? [];
    const rateToDelete = ratesList.find((rate) => rate.id === overrideToDelete);

    return (
        <SidebarPageLayout>
            <div className="space-y-6">
                {/* Header */}
                <div>
                    <h1 className="mb-2 font-bold text-2xl">
                        {menuTitle({ route: '/clientes/cotizaciones' })}
                    </h1>
                    <p className="text-muted-foreground">
                        {t('admin-pages.exchangeRates.subtitle')}
                    </p>
                </div>

                {/* Tabs Navigation */}
                <div className="border-b">
                    <nav className="-mb-px flex space-x-8">
                        <TabButton
                            active={activeTab === 'current'}
                            onClick={() => setActiveTab('current')}
                        >
                            {t('admin-pages.exchangeRates.tabCurrent')}
                        </TabButton>
                        <TabButton
                            active={activeTab === 'history'}
                            onClick={() => setActiveTab('history')}
                        >
                            {t('admin-pages.exchangeRates.tabHistory')}
                        </TabButton>
                        <TabButton
                            active={activeTab === 'config'}
                            onClick={() => setActiveTab('config')}
                        >
                            <SettingsIcon className="mr-2 inline-block h-4 w-4" />
                            {t('admin-pages.exchangeRates.tabConfig')}
                        </TabButton>
                    </nav>
                </div>

                {/* Tab: Current Rates */}
                {activeTab === 'current' && (
                    <div className="space-y-4">
                        {/* Actions */}
                        <div className="flex items-center justify-between gap-4">
                            <div className="text-muted-foreground text-sm">
                                {ratesList.length > 0 &&
                                    tPlural(
                                        'admin-pages.exchangeRates.ratesAvailable',
                                        ratesList.length
                                    )}
                            </div>
                            <div className="flex gap-2">
                                <Button
                                    variant="outline"
                                    onClick={handleFetchNow}
                                    disabled={triggerFetchMutation.isPending}
                                >
                                    <RefreshIcon className="mr-2 h-4 w-4" />
                                    {triggerFetchMutation.isPending
                                        ? t('admin-pages.exchangeRates.updating')
                                        : t('admin-pages.exchangeRates.updateNow')}
                                </Button>
                                <Button onClick={() => setOverrideDialogOpen(true)}>
                                    <AddIcon className="mr-2 h-4 w-4" />
                                    {t('admin-pages.exchangeRates.createOverride')}
                                </Button>
                            </div>
                        </div>

                        {/* Info Card */}
                        <Card className="border-info/30 bg-info/10">
                            <CardContent className="py-4">
                                <p className="text-foreground text-sm">
                                    {t('admin-pages.exchangeRates.infoNote')}
                                </p>
                            </CardContent>
                        </Card>

                        {/* Table */}
                        <DataTable
                            columns={columns}
                            data={ratesList}
                            total={rates?.pagination.total ?? 0}
                            rowId={(row) => row.id}
                            loading={isLoadingRates}
                            error={error}
                            onRetry={() => void refetch()}
                            page={pagination.page}
                            pageSize={pagination.pageSize}
                            onPageChange={(page) => setPagination((prev) => ({ ...prev, page }))}
                            onPageSizeChange={(pageSize) => setPagination({ page: 1, pageSize })}
                            columnVisibility={{}}
                            onColumnVisibilityChange={() => {}}
                        />

                        {/* Manual Override Dialog */}
                        <ManualOverrideDialog
                            open={overrideDialogOpen}
                            onOpenChange={setOverrideDialogOpen}
                            onSubmit={handleSubmitOverride}
                            isSubmitting={createOverrideMutation.isPending}
                        />

                        {/* Delete override confirmation */}
                        <AlertDialog
                            open={overrideToDelete != null}
                            onOpenChange={(open) => {
                                if (!open) setOverrideToDelete(null);
                            }}
                        >
                            <AlertDialogContent>
                                <AlertDialogHeader>
                                    <AlertDialogTitle>
                                        {t('admin-billing.exchangeRates.deleteButton')}
                                    </AlertDialogTitle>
                                    <AlertDialogDescription>
                                        {t('admin-pages.exchangeRates.confirmDelete')}
                                        {rateToDelete ? (
                                            <span
                                                className="mt-2 block font-medium"
                                                data-testid="confirm-subject"
                                            >
                                                {rateToDelete.fromCurrency} →{' '}
                                                {rateToDelete.toCurrency} ·{' '}
                                                {t(
                                                    `admin-billing.exchangeRates.rateTypes.${rateToDelete.rateType}` as TranslationKey
                                                )}{' '}
                                                · {rateToDelete.rate}
                                            </span>
                                        ) : null}
                                    </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                    <AlertDialogCancel onClick={() => setOverrideToDelete(null)}>
                                        {t('admin-billing.common.cancel')}
                                    </AlertDialogCancel>
                                    <AlertDialogAction
                                        onClick={confirmDeleteOverride}
                                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                    >
                                        {t('admin-billing.exchangeRates.deleteButton')}
                                    </AlertDialogAction>
                                </AlertDialogFooter>
                            </AlertDialogContent>
                        </AlertDialog>
                    </div>
                )}

                {/* Tab: History */}
                {activeTab === 'history' && (
                    <div className="space-y-4">
                        <div>
                            <h3 className="mb-2 font-semibold text-lg">
                                {t('admin-pages.exchangeRates.historyTitle')}
                            </h3>
                            <p className="text-muted-foreground text-sm">
                                {t('admin-pages.exchangeRates.historyDesc')}
                            </p>
                        </div>
                        <RateHistoryView />
                    </div>
                )}

                {/* Tab: Configuration */}
                {activeTab === 'config' && (
                    <div className="space-y-4">
                        <div>
                            <h3 className="mb-2 font-semibold text-lg">
                                {t('admin-pages.exchangeRates.configTitle')}
                            </h3>
                            <p className="text-muted-foreground text-sm">
                                {t('admin-pages.exchangeRates.configDesc')}
                            </p>
                        </div>

                        <FetchConfigForm
                            config={(configData ?? null) as ExchangeRateConfig | null}
                            onSubmit={handleUpdateConfig}
                            isSubmitting={updateConfigMutation.isPending}
                        />
                    </div>
                )}
            </div>
        </SidebarPageLayout>
    );
}

/** Reusable tab button component */
function TabButton({
    active,
    onClick,
    children
}: {
    active: boolean;
    onClick: () => void;
    children: React.ReactNode;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={`whitespace-nowrap border-b-2 px-1 py-4 font-medium text-sm ${
                active
                    ? 'border-primary text-primary'
                    : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'
            }`}
        >
            {children}
        </button>
    );
}
