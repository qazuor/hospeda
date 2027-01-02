/**
 * One conversion of listings into a complex or hotel (HOS-55, U13.14): the preparation of its plan.
 */
import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { ConversionPage } from '@/features/accommodation-conversions/ConversionPage';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/pendientes/conversiones/$id')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.ACCOMMODATION_CONVERT),
    component: ConversionRoute
});

function ConversionRoute() {
    const { id } = Route.useParams();
    // The editor keeps what was written: another conversion starts with its own.
    return (
        <ConversionPage
            key={id}
            id={id}
        />
    );
}
