import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { SubscribersScreen } from '@/features/billing-insights/components/SubscribersScreen';
import { parseSubscriberSearch } from '@/features/billing-insights/hooks/useSubscribers';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Protected entry point for the subscriber list. */
export const Route = createFileRoute('/_authed/clientes/suscriptores')({
    validateSearch: parseSubscriberSearch,
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.BILLING_SUBSCRIPTION_INSPECT),
    component: SubscribersPage
});

function SubscribersPage() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <SubscribersScreen
            search={search}
            onSearch={(next) => {
                void navigate({ search: next });
            }}
        />
    );
}
