import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { AddonPurchasesFreezeCard } from '@/features/billing-addon-freeze/components/AddonPurchasesFreezeCard';
import { ProviderWatchAuthorizationCard } from '@/features/billing-provider-watch/components/ProviderWatchAuthorizationCard';
import { ProviderWatchShapesCard } from '@/features/billing-provider-watch/components/ProviderWatchShapesCard';
import { SignupFreezeCard } from '@/features/billing-signup-freeze/components/SignupFreezeCard';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { menuTitle } from '@/lib/nav/menu-labels';

export const Route = createFileRoute('/_authed/clientes/ajustes-de-cobro')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_SETTINGS_VIEW),
    component: BillingSettingsPage
});

/** Billing settings page for signup and addon purchase controls. */
export function BillingSettingsPage() {
    return (
        <SidebarPageLayout title={menuTitle({ route: '/clientes/ajustes-de-cobro' })}>
            <SignupFreezeCard />
            <AddonPurchasesFreezeCard />
            <ProviderWatchAuthorizationCard />
            <ProviderWatchShapesCard />
        </SidebarPageLayout>
    );
}
