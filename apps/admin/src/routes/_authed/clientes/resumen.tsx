import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { BusinessSummaryScreen } from '@/features/billing-insights/components/BusinessSummaryScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Authorized entry point for the business summary. */
export const Route = createFileRoute('/_authed/clientes/resumen')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_SUBSCRIPTION_INSPECT),
    component: BusinessSummaryPage
});

function BusinessSummaryPage() {
    return <BusinessSummaryScreen />;
}
