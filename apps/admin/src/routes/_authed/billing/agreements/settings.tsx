import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { AgreementSettingsPage } from '@/features/billing-agreements/components/AgreementSettingsPage';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Defaults and "how to pay" text of the commercial agreements. */
export const Route = createFileRoute('/_authed/billing/agreements/settings')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_MANAGE_AGREEMENTS),
    component: SettingsRoute
});

function SettingsRoute() {
    return (
        <SidebarPageLayout titleKey="admin-billing.agreements.settings.title">
            <AgreementSettingsPage />
        </SidebarPageLayout>
    );
}
