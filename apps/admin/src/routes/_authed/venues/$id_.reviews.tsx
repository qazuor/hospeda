/**
 * Venue Reviews Tab Route (HOS-2707)
 *
 * Moderation of the owner's replies to this venue's reviews. Counterpart of
 * `accommodations/$id_.reviews.tsx` limited to the replies: the full review
 * moderation pages of the vertical are a separate piece of work (HOS-3051).
 */

import { createFileRoute } from '@tanstack/react-router';
import { PageTabs, venueTabs } from '@/components/layout/PageTabs';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ListingReviewRepliesSection } from '@/features/listing';

export const Route = createFileRoute('/_authed/venues/$id_/reviews')({
    component: VenueReviewsPage
});

function VenueReviewsPage() {
    const { id } = Route.useParams();

    return (
        <SidebarPageLayout titleKey="admin-pages.titles.venuesView">
            <div className="space-y-4">
                <PageTabs
                    tabs={venueTabs}
                    basePath={`/venues/${id}`}
                />

                <ListingReviewRepliesSection
                    vertical="venue"
                    listingId={id}
                />
            </div>
        </SidebarPageLayout>
    );
}
