import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ReferralsScreen } from '@/features/billing-referrals/components/ReferralsScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/clientes/referidos')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_MANAGE_REFERRALS),
    component: ReferralsPage
});

function ReferralsPage() {
    return (
        <SidebarPageLayout titleKey="admin-billing.referrals.title">
            <ReferralsScreen />
        </SidebarPageLayout>
    );
}
