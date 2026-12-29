/**
 * Location-exception requests (HOS-2192): the queue of owner requests to publish
 * at an address another listing holds, with approve and reject.
 */

import { createFileRoute } from '@tanstack/react-router';
import type { LocationExceptionVertical } from '@/features/location-exception-requests/hooks';
import { LocationExceptionRequestsPage } from '@/features/location-exception-requests/LocationExceptionRequestsPage';
import { requireAdminApiAccess } from '@/lib/admin-api-access';

export const Route = createFileRoute('/_authed/platform/location-exception-requests/')({
    // The key is always returned: the router merges this over the raw search, so an
    // omitted key would let the invalid value through.
    validateSearch: ({
        vertical
    }: Record<string, unknown>): { vertical?: LocationExceptionVertical } => ({
        vertical: vertical === 'accommodations' || vertical === 'venues' ? vertical : undefined
    }),
    beforeLoad: ({ context }) => requireAdminApiAccess(context),
    component: LocationExceptionRequestsRoute
});

function LocationExceptionRequestsRoute() {
    const { vertical = 'accommodations' } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
        <LocationExceptionRequestsPage
            vertical={vertical}
            onVerticalChange={(next) => void navigate({ search: { vertical: next } })}
        />
    );
}
