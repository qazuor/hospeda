/**
 * Public stats control (HOS-3217): which figures the public stats page publishes.
 *
 * Reachable from the sidebar under Platform → General settings; there is no
 * auto-discovery in this app.
 */

import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { PublicStatsAdminPage } from '@/features/public-stats/components/PublicStatsAdminPage';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/plataforma/estadisticas-publicas/')({
    beforeLoad: ({ context }) => {
        requireAdminPermission(context, PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE);
    },
    component: PublicStatsRoute
});

function PublicStatsRoute() {
    return (
        <SidebarPageLayout title="Estadísticas públicas">
            <div className="mx-auto max-w-4xl">
                <PublicStatsAdminPage />
            </div>
        </SidebarPageLayout>
    );
}
