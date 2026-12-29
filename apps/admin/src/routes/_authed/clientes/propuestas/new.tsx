import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ProposalBuilder } from '@/features/billing-proposals/components/builder/ProposalBuilder';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Creates a commercial proposal draft. */
export const Route = createFileRoute('/_authed/clientes/propuestas/new')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE),
    component: () => (
        <SidebarPageLayout titleKey="admin-commercial-proposals.common.title">
            <ProposalBuilder />
        </SidebarPageLayout>
    )
});
