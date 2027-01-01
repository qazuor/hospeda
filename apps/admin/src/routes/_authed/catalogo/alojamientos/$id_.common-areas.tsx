/**
 * Accommodation Common Areas Tab Route (HOS-55, U13.4)
 *
 * The shared spaces of a complex or hotel. A common listing has none: it does not show the tab, and
 * this address only says so.
 */

import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { AccommodationSubTabLayout } from '@/features/accommodations/components/AccommodationSubTabLayout';
import { CommonAreasPanel } from '@/features/accommodations/components/units/CommonAreasPanel';
import { useAccommodationQuery } from '@/features/accommodations/hooks/useAccommodationQuery';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/catalogo/alojamientos/$id_/common-areas')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.ACCOMMODATION_VIEW_ALL),
    component: AccommodationCommonAreasPage
});

function AccommodationCommonAreasPage() {
    const { id } = Route.useParams();
    const { data: accommodation } = useAccommodationQuery(id);

    return (
        <AccommodationSubTabLayout
            accommodationId={id}
            entityName={accommodation?.name}
        >
            {accommodation ? (
                <CommonAreasPanel
                    // What was written for a listing never passes to the next one.
                    key={id}
                    accommodationId={id}
                    family={accommodation.family ?? 'SINGLE'}
                    publicationStatus={accommodation.publicationStatus}
                />
            ) : null}
        </AccommodationSubTabLayout>
    );
}
