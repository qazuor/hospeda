/**
 * Conversions of listings into a complex or hotel (HOS-55, U13.14): the list and the way to start one.
 */
import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import {
    ConversionsPage,
    readConversionsSearch
} from '@/features/accommodation-conversions/ConversionsPage';
import { requireAdminPermission } from '@/lib/admin-api-access';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

export const Route = createFileRoute('/_authed/pendientes/conversiones/')({
    validateSearch: readConversionsSearch,
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.ACCOMMODATION_CONVERT),
    component: ConversionsRoute
});

function ConversionsRoute() {
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <ConversionsPage
            {...search}
            onSearchChange={(next) => void navigate({ search: next })}
            onStarted={(id) =>
                void navigate({ to: ADMIN_ROUTES.accommodationConversions.detail, params: { id } })
            }
        />
    );
}
