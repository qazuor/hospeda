import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { PermanentGrantsScreen } from '@/features/billing-permanent-grants/components/PermanentGrantsScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { menuTitle } from '@/lib/nav/menu-labels';

export const Route = createFileRoute('/_authed/clientes/accesos-permanentes')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_GRANT_COMPLIMENTARY),
    validateSearch: z.object({ userId: z.uuid().optional() }),
    component: PermanentGrantsPage
});

function PermanentGrantsPage() {
    const { userId } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <SidebarPageLayout title={menuTitle({ route: '/clientes/accesos-permanentes' })}>
            <PermanentGrantsScreen
                // Another person starts from scratch: no half-made act survives the change.
                key={userId ?? ''}
                initialUserId={userId}
                onSearch={(next) => {
                    void navigate({ search: { userId: next } });
                }}
            />
        </SidebarPageLayout>
    );
}
