/**
 * Cron Jobs Management Page
 *
 * Admin panel for managing and monitoring scheduled cron jobs
 */

import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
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
    const navigate = Route.useNavigate();

    return (
        <ScreenShell
            title={t('admin-billing.cron.title')}
            description={t('admin-billing.cron.description')}
            permissions={{ required: PermissionEnum.SYSTEM_MAINTENANCE_MODE, granted: true }}
        >
            <CronJobsPanel
                failuresOnly={estado === 'con-fallas'}
                onClearFilters={() => {
                    void navigate({ search: {} });
                }}
            />
        </ScreenShell>
    );
}
