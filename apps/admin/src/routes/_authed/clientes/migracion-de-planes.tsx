import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { PlanMigrationScreen } from '@/features/billing-plan-migration/components/PlanMigrationScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { menuTitle } from '@/lib/nav/menu-labels';

/** Protects action 17 with its dedicated SUPER_ADMIN permission. */
export const Route = createFileRoute('/_authed/clientes/migracion-de-planes')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_MIGRATE_PLAN),
    component: PlanMigrationPage
});

function PlanMigrationPage() {
    return (
        <SidebarPageLayout title={menuTitle({ route: '/clientes/migracion-de-planes' })}>
            <PlanMigrationScreen />
        </SidebarPageLayout>
    );
}
