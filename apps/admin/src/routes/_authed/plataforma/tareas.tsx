/**
 * Cron Jobs Management Page
 *
 * Admin panel for managing and monitoring scheduled cron jobs
 */

import { ClockIcon } from '@repo/icons';
import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { CronJobsPanel } from '@/features/cron-jobs';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/plataforma/tareas')({
    validateSearch: (search: Record<string, unknown>): { estado?: 'con-fallas' } =>
        search.estado === 'con-fallas' ? { estado: 'con-fallas' } : {},
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.SYSTEM_MAINTENANCE_MODE),
    component: CronJobsPage
});

function CronJobsPage() {
    const { t } = useTranslations();
    const { estado } = Route.useSearch();

    return (
        <SidebarPageLayout>
            <div className="space-y-6">
                {/* Header */}
                <div className="flex items-start gap-4">
                    <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                        <ClockIcon className="h-6 w-6 text-primary" />
                    </div>
                    <div>
                        <h1 className="mb-2 font-bold text-2xl">{t('admin-billing.cron.title')}</h1>
                        <p className="text-muted-foreground">
                            {t('admin-billing.cron.description')}
                        </p>
                    </div>
                </div>

                {/* Jobs panel */}
                <CronJobsPanel failuresOnly={estado === 'con-fallas'} />
            </div>
        </SidebarPageLayout>
    );
}
