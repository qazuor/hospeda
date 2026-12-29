import { PermissionEnum } from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { fetchApi } from '@/lib/api/client';

export const Route = createFileRoute('/_authed/plataforma/metricas/diagnostico')({
    component: () => (
        <RoutePermissionGuard permissions={[PermissionEnum.DEBUG_TOOLS_ACCESS]}>
            <AnalyticsDebugPage />
        </RoutePermissionGuard>
    )
});

/** Payload of `GET /api/v1/admin/system/health` (SPEC-155 follow-up, card E). */
interface SystemHealth {
    status: 'up' | 'degraded' | 'down';
    db: 'connected' | 'disconnected';
    redis: 'connected' | 'disconnected' | 'unknown';
    uptime: number;
    timestamp: string;
}

async function fetchSystemHealth(): Promise<SystemHealth> {
    const result = await fetchApi<{ data?: SystemHealth }>({
        path: '/api/v1/admin/system/health'
    });
    if (!result.data.data) {
        throw new Error('System health response missing data payload');
    }
    return result.data.data;
}

async function resetMetrics(): Promise<void> {
    await fetchApi({ path: '/api/v1/admin/metrics/reset', method: 'POST' });
}

function AnalyticsDebugPage() {
    const { t } = useTranslations();
    return (
        <SidebarPageLayout titleKey="admin-pages.titles.analyticsDebug">
            <div className="space-y-6">
                <div>
                    <h2 className="mb-2 font-bold text-2xl">
                        {t('admin-pages.analytics.debug.title')}
                    </h2>
                    <p className="text-muted-foreground">
                        {t('admin-pages.analytics.debug.subtitle')}
                    </p>
                </div>
                {/* Child component: with no DEBUG_TOOLS_ACCESS the guard above
                    never mounts it, so no query leaves the page (HOS-3953). */}
                <AnalyticsDebugContent />
            </div>
        </SidebarPageLayout>
    );
}

function AnalyticsDebugContent() {
    const { t } = useTranslations();
    const queryClient = useQueryClient();
    const canViewStatus = useHasPermission(PermissionEnum.SYSTEM_MAINTENANCE_MODE);
    const canResetMetrics = useHasPermission(PermissionEnum.METRICS_RESET);

    const healthQuery = useQuery({
        queryKey: ['admin-system-health'],
        queryFn: fetchSystemHealth,
        staleTime: 30 * 1000, // 30 seconds
        // The endpoint requires SYSTEM_MAINTENANCE_MODE server-side; asking
        // without it would only produce a 403 (HOS-3953).
        enabled: canViewStatus
    });

    const resetMutation = useMutation({
        mutationFn: resetMetrics,
        meta: { errorNotice: 'silent' },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['metrics'] });
        }
    });

    const health = healthQuery.data;
    const status = health?.status;
    const dbStatus = health?.db;

    return (
        <>
            <Card>
                <CardHeader>
                    <CardTitle>{t('admin-pages.analytics.debug.healthChecks')}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    {!canViewStatus && (
                        <p
                            className="text-muted-foreground text-sm"
                            data-testid="no-status-permission"
                        >
                            {t('admin-pages.analytics.debug.noStatusPermission')}
                        </p>
                    )}

                    {canViewStatus && (
                        <>
                            <div className="flex items-center justify-between">
                                <div>
                                    <p className="font-medium">
                                        {t('admin-pages.analytics.debug.apiStatus')}
                                    </p>
                                    <p className="text-muted-foreground text-sm">
                                        {healthQuery.isLoading
                                            ? t('admin-pages.analytics.debug.checking')
                                            : ((health?.timestamp as string | undefined) ?? 'N/A')}
                                    </p>
                                </div>
                                <Badge variant={status === 'up' ? 'default' : 'destructive'}>
                                    {healthQuery.isLoading ? '...' : (status ?? 'unknown')}
                                </Badge>
                            </div>

                            <div className="flex items-center justify-between">
                                <div>
                                    <p className="font-medium">
                                        {t('admin-pages.analytics.debug.dbStatus')}
                                    </p>
                                    <p className="text-muted-foreground text-sm">
                                        {t('admin-pages.analytics.debug.dbConnectionPool')}
                                    </p>
                                </div>
                                <Badge
                                    variant={dbStatus === 'connected' ? 'default' : 'destructive'}
                                >
                                    {healthQuery.isLoading ? '...' : (dbStatus ?? 'unknown')}
                                </Badge>
                            </div>

                            {health?.uptime !== undefined && (
                                <div className="border-t pt-4">
                                    <p className="text-sm">
                                        <span className="font-medium">
                                            {t('admin-pages.analytics.debug.uptime')}
                                        </span>{' '}
                                        {Math.floor(health.uptime)}s
                                    </p>
                                </div>
                            )}
                        </>
                    )}
                </CardContent>
            </Card>

            <Card>
                <CardHeader>
                    <CardTitle>{t('admin-pages.analytics.debug.systemInfo')}</CardTitle>
                </CardHeader>
                <CardContent>
                    <div className="space-y-2 text-sm">
                        <div className="flex justify-between">
                            <span className="text-muted-foreground">
                                {t('admin-pages.analytics.debug.nodeVersion')}
                            </span>
                            <span className="font-mono">
                                {typeof process === 'undefined' ? 'N/A' : process.version}
                            </span>
                        </div>
                        <div className="flex justify-between">
                            <span className="text-muted-foreground">
                                {t('admin-pages.analytics.debug.platform')}
                            </span>
                            <span className="font-mono">{navigator.platform}</span>
                        </div>
                        <div className="flex justify-between">
                            <span className="text-muted-foreground">
                                {t('admin-pages.analytics.debug.userAgent')}
                            </span>
                            <span className="max-w-xs truncate font-mono text-xs">
                                {navigator.userAgent.split(' ').slice(0, 2).join(' ')}
                            </span>
                        </div>
                    </div>
                </CardContent>
            </Card>

            {canResetMetrics && (
                <Card>
                    <CardHeader>
                        <CardTitle>{t('admin-pages.analytics.debug.metricsSection')}</CardTitle>
                    </CardHeader>
                    <CardContent>
                        <div className="space-y-2">
                            <AlertDialog>
                                <AlertDialogTrigger asChild>
                                    <Button
                                        disabled={resetMutation.isPending}
                                        variant="outline"
                                        data-testid="reset-metrics-button"
                                    >
                                        {resetMutation.isPending
                                            ? t('admin-pages.analytics.debug.resetting')
                                            : t('admin-pages.analytics.debug.resetMetrics')}
                                    </Button>
                                </AlertDialogTrigger>
                                <AlertDialogContent data-testid="reset-metrics-dialog">
                                    <AlertDialogHeader>
                                        <AlertDialogTitle>
                                            {t('admin-pages.analytics.debug.resetMetrics')}
                                        </AlertDialogTitle>
                                        <AlertDialogDescription>
                                            {t('admin-pages.analytics.debug.resetMetricsConfirm')}
                                        </AlertDialogDescription>
                                    </AlertDialogHeader>
                                    <AlertDialogFooter>
                                        <AlertDialogCancel data-testid="reset-metrics-cancel">
                                            {t('admin-pages.analytics.debug.cancel')}
                                        </AlertDialogCancel>
                                        <AlertDialogAction
                                            onClick={() => resetMutation.mutate()}
                                            data-testid="reset-metrics-confirm"
                                        >
                                            {t(
                                                'admin-pages.analytics.debug.resetMetricsConfirmAction'
                                            )}
                                        </AlertDialogAction>
                                    </AlertDialogFooter>
                                </AlertDialogContent>
                            </AlertDialog>
                            {resetMutation.isSuccess && (
                                <p
                                    className="text-sm text-success"
                                    data-testid="reset-metrics-success"
                                >
                                    {t('admin-pages.analytics.debug.resetMetricsDone')}
                                </p>
                            )}
                            {resetMutation.isError && (
                                <p
                                    className="text-destructive text-sm"
                                    data-testid="reset-metrics-error"
                                >
                                    {t('admin-pages.analytics.debug.resetMetricsError')}
                                </p>
                            )}
                        </div>
                    </CardContent>
                </Card>
            )}
        </>
    );
}
