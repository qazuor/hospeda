import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { settingsRouteComponent } from '@/components/layout/settings-route-component';
import { ProposalSettingsPage } from '@/features/billing-proposals/components/ProposalSettingsPage';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Default validity and general conditions of the commercial proposals. */
export const Route = createFileRoute('/_authed/clientes/propuestas/ajustes')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE),
    component: settingsRouteComponent({
        titleKey: 'admin-commercial-proposals.settings.title',
        Page: ProposalSettingsPage
    })
});
