import { createFileRoute } from '@tanstack/react-router';
import { PageTabs, venueTabs } from '@/components/layout/PageTabs';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ListingReviewRepliesSection } from '@/features/listing/components/ListingReviewRepliesSection';
import {
    ListingReviewsSection,
    useListingReviewFilters
} from '@/features/listing/components/ListingReviewsSection';
import { VenueReviewDimensions } from '@/features/venue/components/VenueReviewDimensions';
import { venueHooks } from '@/features/venue/hooks/useVenueQuery';

/** Moderation route for reviews and owner replies on one venue. */
export const Route = createFileRoute('/_authed/venues/$id_/reviews')({
    component: VenueReviewsPage
});

function VenueReviewsPage() {
    const { id } = Route.useParams();
    return (
        <VenueReviews
            key={id}
            id={id}
        />
    );
}

function VenueReviews({ id }: { readonly id: string }) {
    const filters = useListingReviewFilters();
    const reviews = venueHooks.useReviewsQuery({
        page: filters.page,
        pageSize: filters.pageSize,
        filters: { ...filters.status, venueId: id }
    });
    const moderate = venueHooks.useModerateReviewMutation();

    return (
        <SidebarPageLayout titleKey="admin-pages.titles.venuesView">
            <div className="space-y-4">
                <PageTabs
                    tabs={venueTabs}
                    basePath={`/venues/${id}`}
                />

                <ListingReviewsSection
                    filters={filters}
                    reviews={reviews}
                    moderate={moderate}
                    renderDimensions={(review) => <VenueReviewDimensions rating={review.rating} />}
                />
                <ListingReviewRepliesSection
                    vertical="venue"
                    listingId={id}
                />
            </div>
        </SidebarPageLayout>
    );
}
