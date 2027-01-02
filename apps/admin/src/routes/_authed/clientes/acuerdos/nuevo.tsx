import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { AgreementReplacementScreen } from '@/features/billing-agreements/components/wizard/AgreementReplacementScreen';
import { AgreementWizardScreen } from '@/features/billing-agreements/components/wizard/AgreementWizardScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Permission-gated agreement wizard; terms remain in memory until staff offers them. */
export const Route = createFileRoute('/_authed/clientes/acuerdos/nuevo')({
    validateSearch: z.object({ fromAgreement: z.string().uuid().optional().catch(undefined) }),
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_MANAGE_AGREEMENTS),
    component: NewAgreementRoute
});

function NewAgreementRoute() {
    const { fromAgreement } = Route.useSearch();
    return (
        <SidebarPageLayout titleKey="admin-billing.agreements.list.newAgreement">
            {fromAgreement ? (
                <AgreementReplacementScreen agreementId={fromAgreement} />
            ) : (
                <AgreementWizardScreen />
            )}
        </SidebarPageLayout>
    );
}
