import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { AgreementDetailScreen } from '@/features/billing-agreements/components/detail/AgreementDetailScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Permission-gated agreement detail; action pages can remain siblings. */
export const Route = createFileRoute('/_authed/clientes/acuerdos/$agreementId/')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_MANAGE_AGREEMENTS),
    component: AgreementDetailPage
});

function AgreementDetailPage() {
    const { agreementId } = Route.useParams();
    return (
        <SidebarPageLayout titleKey="admin-billing.agreements.detail.title">
            <AgreementDetailScreen
                key={agreementId}
                agreementId={agreementId}
            />
        </SidebarPageLayout>
    );
}
