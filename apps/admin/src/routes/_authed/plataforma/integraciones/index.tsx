/**
 * Plataforma → Integraciones (HOS-2780, spec section 9).
 *
 * Lists the outbound integration clients and the quarantined events. Gated by
 * INTEGRATION_CLIENT_VIEW, the same permission the sidebar entry declares and
 * the API enforces; mutations additionally need INTEGRATION_CLIENT_MANAGE.
 */

import {
    type IntegrationDeliveryStatus,
    IntegrationDeliveryStatusSchema,
    PermissionEnum
} from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { IntegrationsScreen } from '@/features/integrations/components/IntegrationsScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/plataforma/integraciones/')({
    validateSearch: (
        search: Record<string, unknown>
    ): { solapa?: 'entregas' | 'quarantine'; estado?: IntegrationDeliveryStatus } => ({
        solapa:
            search.solapa === 'entregas' || search.solapa === 'quarantine'
                ? search.solapa
                : undefined,
        estado: IntegrationDeliveryStatusSchema.safeParse(search.estado).data
    }),
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.INTEGRATION_CLIENT_VIEW),
    component: IntegrationsPage
});

function IntegrationsPage() {
    const { solapa, estado } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <SidebarPageLayout titleKey="admin-integrations.title">
            <IntegrationsScreen
                tab={solapa ?? 'clients'}
                status={estado ?? null}
                onTabChange={(tab) =>
                    void navigate({
                        search: (previous) => ({
                            ...previous,
                            solapa: tab === 'entregas' || tab === 'quarantine' ? tab : undefined
                        })
                    })
                }
                onStatusChange={(status) =>
                    void navigate({
                        search: (previous) => ({ ...previous, estado: status ?? undefined })
                    })
                }
            />
        </SidebarPageLayout>
    );
}
