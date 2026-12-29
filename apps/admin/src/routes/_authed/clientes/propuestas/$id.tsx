import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ProposalDetailPage } from '@/features/billing-proposals/components/detail/ProposalDetailPage';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Detail of a commercial proposal, with its versions and their PDFs. */
export const Route = createFileRoute('/_authed/clientes/propuestas/$id')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE),
    component: DetailRoute
});

function DetailRoute() {
    const { id } = Route.useParams();
    return (
        <SidebarPageLayout titleKey="admin-commercial-proposals.detail.title">
            <ProposalDetailPage id={id} />
        </SidebarPageLayout>
    );
}
