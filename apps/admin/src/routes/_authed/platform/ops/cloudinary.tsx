/**
 * Cloudinary Usage Page (HOS-2952)
 *
 * Shows the Cloudinary credit usage measured by the `cloudinary-usage-watch` cron and
 * whether it is at or above the alert threshold.
 */

import { MetricsIcon } from '@repo/icons';
import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { CloudinaryUsagePanel } from '@/features/cloudinary-usage';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/platform/ops/cloudinary')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.SYSTEM_MAINTENANCE_MODE),
    component: CloudinaryUsagePage
});

function CloudinaryUsagePage() {
    const { t } = useTranslations();

    return (
        <SidebarPageLayout>
            <div className="space-y-6">
                <div className="flex items-start gap-4">
                    <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                        <MetricsIcon className="h-6 w-6 text-primary" />
                    </div>
                    <div>
                        <h1 className="mb-2 font-bold text-2xl">
                            {t('admin-pages.cloudinaryUsage.title')}
                        </h1>
                        <p className="text-muted-foreground">
                            {t('admin-pages.cloudinaryUsage.description')}
                        </p>
                    </div>
                </div>
                <div className="max-w-2xl">
                    <CloudinaryUsagePanel />
                </div>
            </div>
        </SidebarPageLayout>
    );
}
