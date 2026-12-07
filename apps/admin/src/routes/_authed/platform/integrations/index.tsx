/**
 * Plataforma → Integraciones (HOS-2780, spec section 9).
 *
 * Lists the outbound integration clients and the quarantined events. Gated by
 * INTEGRATION_CLIENT_VIEW, the same permission the sidebar entry declares and
 * the API enforces; mutations additionally need INTEGRATION_CLIENT_MANAGE.
 */

import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { IntegrationsScreen } from '@/features/integrations/components/IntegrationsScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/platform/integrations/')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.INTEGRATION_CLIENT_VIEW),
    component: IntegrationsPage
});

function IntegrationsPage() {
    return (
        <SidebarPageLayout titleKey="admin-integrations.title">
            <IntegrationsScreen />
        </SidebarPageLayout>
    );
}
