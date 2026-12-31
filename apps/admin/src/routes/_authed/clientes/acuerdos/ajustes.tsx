import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { settingsRouteComponent } from '@/components/layout/settings-route-component';
import { AgreementSettingsPage } from '@/features/billing-agreements/components/AgreementSettingsPage';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Defaults and "how to pay" text of the commercial agreements. */
export const Route = createFileRoute('/_authed/clientes/acuerdos/ajustes')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_MANAGE_AGREEMENTS),
    component: settingsRouteComponent({
        titleKey: 'admin-billing.agreements.settings.title',
        Page: AgreementSettingsPage
    })
});
