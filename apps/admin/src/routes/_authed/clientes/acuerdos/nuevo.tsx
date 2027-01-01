import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { AgreementWizardScreen } from '@/features/billing-agreements/components/wizard/AgreementWizardScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Permission-gated agreement wizard; terms remain in memory until staff offers them. */
export const Route = createFileRoute('/_authed/clientes/acuerdos/nuevo')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_MANAGE_AGREEMENTS),
    component: NewAgreementRoute
});

function NewAgreementRoute() {
    return (
        <SidebarPageLayout titleKey="admin-billing.agreements.list.newAgreement">
            <AgreementWizardScreen />
        </SidebarPageLayout>
    );
}
