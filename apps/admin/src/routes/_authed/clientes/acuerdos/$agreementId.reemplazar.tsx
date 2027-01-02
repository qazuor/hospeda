import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { AgreementOfferReplaceScreen } from '@/features/billing-agreements/components/wizard/AgreementReplacementScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Permission-gated replacement of the pending offer of one agreement. */
export const Route = createFileRoute('/_authed/clientes/acuerdos/$agreementId/reemplazar')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_MANAGE_AGREEMENTS),
    component: ReplaceOfferRoute
});

function ReplaceOfferRoute() {
    const { agreementId } = Route.useParams();
    return (
        <SidebarPageLayout titleKey="admin-billing.agreements.replace.title">
            <AgreementOfferReplaceScreen agreementId={agreementId} />
        </SidebarPageLayout>
    );
}
