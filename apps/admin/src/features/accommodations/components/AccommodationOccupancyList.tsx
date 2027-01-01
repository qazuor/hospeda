/**
 * AccommodationOccupancyList — read-only occupancy table for the admin
 * accommodation detail page (HOS-43 Phase 1, spec section 9).
 *
 * Renders every occupied day for an accommodation as a compact table
 * (date / origin badge / note). No editing affordances — this is a staff
 * read-only view, gated server-side by `ACCOMMODATION_OCCUPANCY_VIEW`.
 */

import { useTranslations } from '@repo/i18n';
import type { AccommodationFamily } from '@repo/schemas';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { useAccommodationOccupancyQuery } from '../hooks/useAccommodationOccupancyQuery';
import { OccupancyTable } from './occupancy/OccupancyTable';
import { UnitOccupancy } from './occupancy/UnitOccupancy';

/** Props for {@link AccommodationOccupancyList}. */
export interface AccommodationOccupancyListProps {
    /** UUID of the accommodation whose occupancy calendar is displayed. */
    readonly accommodationId: string;
    /** What the listing is. A complex or hotel is read by month and told by unit (HOS-55). */
    readonly family?: AccommodationFamily | null;
}

/** The occupied days of a listing. */
export function AccommodationOccupancyList({
    accommodationId,
    family
}: AccommodationOccupancyListProps) {
    if (family && family !== 'SINGLE') return <UnitOccupancy accommodationId={accommodationId} />;
    return <ListingOccupancy accommodationId={accommodationId} />;
}

function ListingOccupancy({ accommodationId }: { readonly accommodationId: string }) {
    const { t } = useTranslations();
    const {
        data: occupancy = [],
        isLoading,
        isError,
        error,
        refetch
    } = useAccommodationOccupancyQuery(accommodationId);

    if (isLoading) {
        return (
            <div
                className="space-y-3"
                data-testid="occupancy-loading"
            >
                {Array.from({ length: 4 }).map((_, i) => (
                    <div
                        // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton placeholder
                        key={i}
                        className="h-10 animate-pulse rounded-md bg-muted"
                    />
                ))}
            </div>
        );
    }

    if (isError) {
        return (
            <QueryErrorState
                error={error}
                title={t('admin-pages.accommodations.occupancy.loadError')}
                onRetry={() => void refetch()}
            />
        );
    }

    if (occupancy.length === 0) {
        return (
            <p className="text-muted-foreground text-sm">
                {t('admin-pages.accommodations.occupancy.empty')}
            </p>
        );
    }

    return <OccupancyTable rows={occupancy} />;
}
