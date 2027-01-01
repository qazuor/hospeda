/**
 * Accommodation Units Tab Route (HOS-55, U13.3)
 *
 * The groups and units of a complex or hotel. A common listing has none: it does not show the tab,
 * and this address only says so.
 */

import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { AccommodationSubTabLayout } from '@/features/accommodations/components/AccommodationSubTabLayout';
import { UnitGroupsPanel } from '@/features/accommodations/components/units/UnitGroupsPanel';
import { useAccommodationQuery } from '@/features/accommodations/hooks/useAccommodationQuery';
import { requireAdminPermission } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/catalogo/alojamientos/$id_/units')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.ACCOMMODATION_VIEW_ALL),
    component: AccommodationUnitsPage
});

function AccommodationUnitsPage() {
    const { id } = Route.useParams();
    const { data: accommodation } = useAccommodationQuery(id);

    return (
        <AccommodationSubTabLayout
            accommodationId={id}
            entityName={accommodation?.name}
        >
            {accommodation ? (
                <UnitGroupsPanel
                    // What was written for a listing never passes to the next one.
                    key={id}
                    accommodationId={id}
                    family={accommodation.family ?? 'SINGLE'}
                    publicationStatus={accommodation.publicationStatus}
                    currency={accommodation.price?.currency}
                />
            ) : null}
        </AccommodationSubTabLayout>
    );
}
