import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { PartnerApplicationPanelScreen } from '@/features/partner-applications/components/PartnerApplicationPanelScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { menuTitle } from '@/lib/nav/menu-labels';

export const Route = createFileRoute('/_authed/clientes/aliados/postulaciones/')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.PARTNER_RESOLVE_APPLICATION),
    component: PartnerApplicationPanelPage
});

function PartnerApplicationPanelPage() {
    return (
        <SidebarPageLayout title={menuTitle({ route: '/clientes/aliados/postulaciones' })}>
            <PartnerApplicationPanelScreen />
        </SidebarPageLayout>
    );
}
