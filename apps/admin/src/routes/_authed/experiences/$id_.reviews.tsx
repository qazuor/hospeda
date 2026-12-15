/**
 * Experience Reviews Tab Route (HOS-2707)
 *
 * Moderation of the owner's replies to this experience's reviews. Counterpart of
 * `accommodations/$id_.reviews.tsx` limited to the replies: the full review
 * moderation pages of the vertical are a separate piece of work (HOS-3051).
 */

import { createFileRoute } from '@tanstack/react-router';
import { experienceTabs, PageTabs } from '@/components/layout/PageTabs';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ListingReviewRepliesSection } from '@/features/listing';

export const Route = createFileRoute('/_authed/experiences/$id_/reviews')({
    component: ExperienceReviewsPage
});

function ExperienceReviewsPage() {
    const { id } = Route.useParams();

    return (
        <SidebarPageLayout titleKey="admin-pages.titles.experiencesView">
            <div className="space-y-4">
                <PageTabs
                    tabs={experienceTabs}
                    basePath={`/experiences/${id}`}
                />

                <ListingReviewRepliesSection
                    vertical="experience"
                    listingId={id}
                />
            </div>
        </SidebarPageLayout>
    );
}
