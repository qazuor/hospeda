/**
 * Personal access links of the public stats page (HOS-3217 F2): issue one per
 * prospective client, see its openings, revoke it.
 *
 * Reachable from the sidebar under Platform → General settings.
 */

import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { AccessLinksPage } from '@/features/public-stats/components/AccessLinksPage';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/platform/public-stats/links')({
    beforeLoad: ({ context }) => {
        requireAdminPermission(context, PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE);
    },
    component: AccessLinksRoute
});

function AccessLinksRoute() {
    return (
        <SidebarPageLayout title="Enlaces personales de estadísticas">
            <div className="mx-auto max-w-6xl">
                <AccessLinksPage />
            </div>
        </SidebarPageLayout>
    );
}
