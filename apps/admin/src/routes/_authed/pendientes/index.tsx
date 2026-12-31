import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { PendingWorkTable } from '@/features/pending-work/components/PendingWorkTable';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Pending work is available to users with panel access. */
export const Route = createFileRoute('/_authed/pendientes/')({
    beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.ACCESS_PANEL_ADMIN),
    component: PendingWorkPage
});

function PendingWorkPage() {
    return (
        <SidebarPageLayout titleKey="admin-pages.pendingWork.title">
            <div data-tour="pending-work">
                <PendingWorkTable />
            </div>
        </SidebarPageLayout>
    );
}
