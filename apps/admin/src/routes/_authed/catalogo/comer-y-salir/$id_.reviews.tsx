import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, Link } from '@tanstack/react-router';
import { PageTabs, venueTabs } from '@/components/layout/PageTabs';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { ListingReviewDimensions } from '@/features/listing/components/ListingReviewDimensions';
import { ListingReviewRepliesSection } from '@/features/listing/components/ListingReviewRepliesSection';
import {
    ListingReviewsSection,
    useListingReviewFilters
} from '@/features/listing/components/ListingReviewsSection';
import { venueHooks } from '@/features/venue/hooks/useVenueQuery';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Moderation route for reviews and owner replies on one venue. */
export const Route = createFileRoute('/_authed/catalogo/comer-y-salir/$id_/reviews')({
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.VENUE_MODERATE_REVIEW),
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
    const { t } = useTranslations();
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
                    basePath={`/catalogo/comer-y-salir/${id}`}
                />

                <Link
                    className="underline"
                    to="/pendientes/resenas"
                    search={{ tipo: 'locales', estado: 'todas', venueId: id, page: 1 }}
                >
                    {t('admin-pages.reviewQueue.viewAll')}
                </Link>
                <ListingReviewsSection
                    filters={filters}
                    reviews={reviews}
                    moderate={moderate}
                    renderDimensions={(review) => (
                        <ListingReviewDimensions
                            vertical="venue"
                            rating={review.rating}
                        />
                    )}
                />
                <ListingReviewRepliesSection
                    vertical="venue"
                    listingId={id}
                />
            </div>
        </SidebarPageLayout>
    );
}
