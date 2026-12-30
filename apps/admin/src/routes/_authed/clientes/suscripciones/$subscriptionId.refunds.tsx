/**
 * Subscription refunds page (HOS-2929)
 *
 * The payments of one subscription and administrative action 14 on each one that can take it.
 * Gated by `BILLING_SUBSCRIPTION_INSPECT` in `beforeLoad` and again by the screen; the settlement
 * form is gated by `BILLING_SETTLE_EXTERNAL`.
 */

import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { SubscriptionRefundsScreen } from '@/features/billing-subscription-refunds/components/SubscriptionRefundsScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/clientes/suscripciones/$subscriptionId/refunds')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_SUBSCRIPTION_INSPECT),
    component: SubscriptionRefundsPage
});

function SubscriptionRefundsPage() {
    const { subscriptionId } = Route.useParams();
    return (
        <SidebarPageLayout titleKey="admin-billing.subscriptionRefunds.title">
            <SubscriptionRefundsScreen subscriptionId={subscriptionId} />
        </SidebarPageLayout>
    );
}
