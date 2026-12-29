import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ProposedRefundsScreen } from '@/features/billing-refunds/components/ProposedRefundsScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { menuTitle } from '@/lib/nav/menu-labels';

export const Route = createFileRoute('/_authed/clientes/devoluciones')({
    beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.BILLING_REFUND),
    component: ProposedRefundsPage
});

function ProposedRefundsPage() {
    return (
        <SidebarPageLayout title={menuTitle({ route: '/clientes/devoluciones' })}>
            <ProposedRefundsScreen />
        </SidebarPageLayout>
    );
}
