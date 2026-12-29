import { createFileRoute } from '@tanstack/react-router';
import { experienceTabs, PageTabs } from '@/components/layout/PageTabs';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { experienceHooks } from '@/features/experience/hooks/useExperienceQuery';
import { ListingReviewDimensions } from '@/features/listing/components/ListingReviewDimensions';
import { ListingReviewRepliesSection } from '@/features/listing/components/ListingReviewRepliesSection';
import {
    ListingReviewsSection,
    useListingReviewFilters
} from '@/features/listing/components/ListingReviewsSection';

/** Moderation route for reviews and owner replies on one experience. */
export const Route = createFileRoute('/_authed/catalogo/experiencias/$id_/reviews')({
    component: ExperienceReviewsPage
});

function ExperienceReviewsPage() {
    const { id } = Route.useParams();
    return (
        <ExperienceReviews
            key={id}
            id={id}
        />
    );
}

function ExperienceReviews({ id }: { readonly id: string }) {
    const filters = useListingReviewFilters();
    const reviews = experienceHooks.useReviewsQuery({
        page: filters.page,
        pageSize: filters.pageSize,
        filters: { ...filters.status, experienceId: id }
    });
    const moderate = experienceHooks.useModerateReviewMutation();

    return (
        <SidebarPageLayout titleKey="admin-pages.titles.experiencesView">
            <div className="space-y-4">
                <PageTabs
                    tabs={experienceTabs}
                    basePath={`/catalogo/experiencias/${id}`}
                />

                <ListingReviewsSection
                    filters={filters}
                    reviews={reviews}
                    moderate={moderate}
                    renderDimensions={(review) => (
                        <ListingReviewDimensions
                            vertical="experience"
                            rating={review.rating}
                        />
                    )}
                />
                <ListingReviewRepliesSection
                    vertical="experience"
                    listingId={id}
                />
            </div>
        </SidebarPageLayout>
    );
}
