/**
 * Accommodation Reviews Tab Route
 *
 * Displays and manages reviews for a specific accommodation.
 */

import { formatNumber } from '@repo/i18n';
import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AccommodationReviewRepliesSection } from '@/features/accommodations/components/AccommodationReviewRepliesSection';
import { AccommodationSubTabLayout } from '@/features/accommodations/components/AccommodationSubTabLayout';
import { useAccommodationQuery } from '@/features/accommodations/hooks/useAccommodationQuery';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';

export const Route = createFileRoute('/_authed/catalogo/alojamientos/$id_/reviews')({
    component: AccommodationReviewsPage
});

function StarRating({ rating }: { rating: number }) {
    return (
        <div className="flex gap-0.5">
            {Array.from({ length: 5 }).map((_, i) => (
                <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: static star rating (always 5 stars)
                    key={i}
                    className={
                        i < Math.round(rating) ? 'text-yellow-500' : 'text-muted-foreground/30'
                    }
                >
                    ★
                </span>
            ))}
        </div>
    );
}

function AccommodationReviewsPage() {
    const { id } = Route.useParams();
    const { t, locale } = useTranslations();
    const permissions = useUserPermissions();
    const { data: accommodation, isLoading } = useAccommodationQuery(id);

    const reviewsCount = accommodation?.reviewsCount || 0;
    const averageRating = accommodation?.averageRating || 0;

    return (
        <AccommodationSubTabLayout
            accommodationId={id}
            entityName={accommodation?.name}
        >
            <div className="rounded-lg border bg-card p-6">
                <h2 className="mb-4 font-semibold text-lg">{t('admin-tabs.reviews')}</h2>
                {permissions.includes(PermissionEnum.ACCESS_API_ADMIN) &&
                permissions.includes(PermissionEnum.ACCOMMODATION_REVIEW_VIEW) ? (
                    <Link
                        className="mb-4 inline-block underline"
                        to="/pendientes/resenas"
                        search={{
                            tipo: 'alojamientos',
                            estado: 'todas',
                            accommodationId: id,
                            page: 1
                        }}
                    >
                        {t('admin-pages.reviewQueue.viewAll')}
                    </Link>
                ) : null}

                {isLoading ? (
                    <div className="space-y-4">
                        <div className="h-32 animate-pulse rounded-md bg-muted" />
                        {Array.from({ length: 3 }).map((_, i) => (
                            <div
                                // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton placeholder
                                key={i}
                                className="h-24 animate-pulse rounded-md bg-muted"
                            />
                        ))}
                    </div>
                ) : reviewsCount === 0 ? (
                    <p className="text-muted-foreground">
                        {t('admin-pages.accommodations.reviews.noReviews')}
                    </p>
                ) : (
                    <Card>
                        <CardHeader>
                            <CardTitle className="text-lg">
                                {t('admin-pages.accommodations.reviews.summary')}
                            </CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                                <div className="space-y-2">
                                    <p className="text-muted-foreground text-sm">
                                        {t('admin-pages.accommodations.reviews.averageRating')}
                                    </p>
                                    <div className="flex items-center gap-3">
                                        <StarRating rating={averageRating} />
                                        <span className="font-semibold text-2xl">
                                            {formatNumber({
                                                value: averageRating,
                                                locale,
                                                options: {
                                                    minimumFractionDigits: 1,
                                                    maximumFractionDigits: 1
                                                }
                                            })}
                                        </span>
                                    </div>
                                </div>
                                <div className="space-y-2">
                                    <p className="text-muted-foreground text-sm">
                                        {t('admin-pages.accommodations.reviews.totalReviews')}
                                    </p>
                                    <p className="font-semibold text-2xl">{reviewsCount}</p>
                                </div>
                            </div>
                        </CardContent>
                    </Card>
                )}
            </div>

            {/* HOS-2675: out of the summary, so a reply waiting for moderation shows with no
                approved review too (HOS-4158). */}
            <AccommodationReviewRepliesSection accommodationId={id} />
        </AccommodationSubTabLayout>
    );
}
