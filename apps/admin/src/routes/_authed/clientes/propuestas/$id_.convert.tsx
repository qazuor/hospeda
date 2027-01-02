import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ProposalConversionPage } from '@/features/billing-proposals/components/convert/ProposalConversionPage';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Agreement wizard prefilled from an accepted proposal; it needs both permissions (AC-6.8). */
export const Route = createFileRoute('/_authed/clientes/propuestas/$id_/convert')({
    beforeLoad: ({ context }) => {
        requireAdminPermission(context, PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE);
        requireAdminPermission(context, PermissionEnum.BILLING_MANAGE_AGREEMENTS);
    },
    component: ConvertRoute
});

function ConvertRoute() {
    const { id } = Route.useParams();
    return (
        <SidebarPageLayout titleKey="admin-commercial-proposals.convert.title">
            <ProposalConversionPage
                key={id}
                id={id}
            />
        </SidebarPageLayout>
    );
}
