/**
 * Integration client detail (HOS-2780): settings, credential rotation,
 * historical backfill and deliveries. Same gate as the list.
 */

import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ClientDetailScreen } from '@/features/integrations/components/ClientDetailScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/plataforma/integraciones/$id')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.INTEGRATION_CLIENT_VIEW),
    component: IntegrationClientPage
});

function IntegrationClientPage() {
    const { id } = Route.useParams();
    return (
        <SidebarPageLayout titleKey="admin-integrations.title">
            <ClientDetailScreen clientId={id} />
        </SidebarPageLayout>
    );
}
