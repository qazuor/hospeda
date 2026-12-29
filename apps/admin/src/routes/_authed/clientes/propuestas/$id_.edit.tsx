import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ProposalBuilder } from '@/features/billing-proposals/components/builder/ProposalBuilder';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Edits the proposal's open draft. */
export const Route = createFileRoute('/_authed/clientes/propuestas/$id_/edit')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE),
    component: EditRoute
});
function EditRoute() {
    const { id } = Route.useParams();
    return (
        <SidebarPageLayout titleKey="admin-commercial-proposals.common.title">
            <ProposalBuilder
                key={id}
                id={id}
            />
        </SidebarPageLayout>
    );
}
