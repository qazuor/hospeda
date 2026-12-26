import { AdminSubscriptionListQuerySchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput } from '@tanstack/react-router';
import { useCallback } from 'react';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { SubscriptionsListScreen } from '@/features/billing-subscriptions/components/SubscriptionsListScreen';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Administrative subscription finder and list. */
export const Route = createFileRoute('/_authed/billing/subscriptions/')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_SUBSCRIPTION_INSPECT),
    validateSearch: (search: Record<string, unknown> & SearchSchemaInput) =>
        AdminSubscriptionListQuerySchema.extend({
            page: AdminSubscriptionListQuerySchema.shape.page.catch(1),
            pageSize: AdminSubscriptionListQuerySchema.shape.pageSize.catch(20),
            q: AdminSubscriptionListQuerySchema.shape.q.catch(undefined),
            vertical: AdminSubscriptionListQuerySchema.shape.vertical.catch(undefined),
            status: AdminSubscriptionListQuerySchema.shape.status.catch(undefined)
        })
            .strip()
            .parse(search),
    component: SubscriptionsPage
});

function SubscriptionsPage() {
    const filters = Route.useSearch();
    const navigate = Route.useNavigate();
    const onSearchChange = useCallback(
        (q: string | undefined) => {
            void navigate({ search: (previous) => ({ ...previous, q, page: 1 }), replace: true });
        },
        [navigate]
    );
    return (
        <SidebarPageLayout titleKey="admin-billing.subscriptionAdmin.title">
            <SubscriptionsListScreen
                filters={filters}
                onSearchChange={onSearchChange}
                onFiltersChange={(next) =>
                    void navigate({ search: (previous) => ({ ...previous, ...next }) })
                }
            />
        </SidebarPageLayout>
    );
}
