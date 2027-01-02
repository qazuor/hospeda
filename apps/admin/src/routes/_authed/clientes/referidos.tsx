import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ReferralsScreen } from '@/features/billing-referrals/components/ReferralsScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/clientes/referidos')({
    validateSearch: z.object({ referrerUserId: z.string().uuid().optional().catch(undefined) }),
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_MANAGE_REFERRALS),
    component: ReferralsPage
});

function ReferralsPage() {
    const { referrerUserId } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <SidebarPageLayout titleKey="admin-billing.referrals.title">
            <ReferralsScreen
                referrerUserId={referrerUserId}
                onReferrerChange={(id) => void navigate({ search: { referrerUserId: id } })}
            />
        </SidebarPageLayout>
    );
}
