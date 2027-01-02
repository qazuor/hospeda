import { formatNumber } from '@repo/i18n';
import type { ExperienceReview, VenueReview } from '@repo/schemas';
import { type ReactNode, useState } from 'react';
import { ModerationReasonInput } from '@/components/moderation/ModerationReasonInput';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useModerationReason } from '@/hooks/use-moderation-reason';
import { useTranslations } from '@/hooks/use-translations';
import { translateRefusalReason } from '@/lib/errors';
import type { ModerateReviewInput } from '../hooks/createListingEntityHooks';

const statusKeys = {
    PENDING: 'admin-pages.listingReviewReplies.statePending',
    APPROVED: 'admin-pages.listingReviewReplies.stateApproved',
    REJECTED: 'admin-pages.listingReviewReplies.stateRejected'
} as const;

type Review = ExperienceReview | VenueReview;
type Filter = keyof typeof statusKeys | 'ALL';

/** Keeps pagination and the server-side moderation filter in sync. */
export function useListingReviewFilters() {
    const [filter, setFilter] = useState<Filter>('ALL');
    const [page, setPage] = useState(1);
    const status: Readonly<Record<string, string>> = filter === 'ALL' ? {} : { status: filter };
    return {
        filter,
        changeFilter: (value: Filter) => {
            setFilter(value);
            setPage(1);
        },
        status,
        page,
        pageSize: 20,
        setPage
    };
}

interface ListingReviewsSectionProps<TReview extends Review> {
    readonly filters: ReturnType<typeof useListingReviewFilters>;
    readonly reviews: {
        readonly data?: {
            readonly items: readonly TReview[];
            readonly pagination: { total: number };
        };
        readonly isLoading: boolean;
        readonly isError: boolean;
    };
    readonly moderate: {
        readonly mutate: (input: ModerateReviewInput) => void;
        readonly isPending: boolean;
        readonly isError: boolean;
        readonly error?: unknown;
    };
    readonly renderDimensions?: (review: TReview) => ReactNode;
}

/** Displays and moderates reviews scoped by the caller to a single listing. */
export function ListingReviewsSection<TReview extends Review>({
    filters,
    reviews,
    moderate,
    renderDimensions
}: ListingReviewsSectionProps<TReview>) {
    const { t } = useTranslations();
    const { page, pageSize, setPage } = filters;
    const items = reviews.data?.items ?? [];
    const totalPages = Math.max(1, Math.ceil((reviews.data?.pagination.total ?? 0) / pageSize));

    return (
        <section className="space-y-4 rounded-lg border bg-card p-6">
            <h2 className="font-semibold text-lg">{t('admin-tabs.reviews')}</h2>
            <label className="flex items-center gap-2 text-sm">
                {t('admin-pages.listingReviews.filter')}
                <select
                    className="rounded-md border border-input bg-background px-3 py-1.5"
                    value={filters.filter}
                    onChange={(event) => {
                        const value = event.currentTarget.value;
                        if (
                            value === 'ALL' ||
                            value === 'PENDING' ||
                            value === 'APPROVED' ||
                            value === 'REJECTED'
                        ) {
                            filters.changeFilter(value);
                        }
                    }}
                >
                    <option value="ALL">{t('admin-pages.listingReviewReplies.filterAll')}</option>
                    {Object.entries(statusKeys).map(([status, key]) => (
                        <option
                            key={status}
                            value={status}
                        >
                            {t(key)}
                        </option>
                    ))}
                </select>
            </label>
            {moderate.isError && (
                <p role="alert">
                    {translateRefusalReason({
                        error: moderate.error,
                        t,
                        fallback: t('admin-pages.listingReviews.moderateError')
                    })}
                </p>
            )}
            {reviews.isError ? (
                <p role="alert">{t('admin-pages.listingReviews.loadError')}</p>
            ) : reviews.isLoading ? (
                <p role="status">{t('common.loading')}</p>
            ) : items.length === 0 ? (
                <p className="text-muted-foreground">{t('admin-pages.listingReviews.empty')}</p>
            ) : (
                <ul className="space-y-3">
                    {items.map((review) => (
                        <li key={review.id}>
                            <ReviewCard
                                review={review}
                                moderate={moderate}
                            >
                                {renderDimensions?.(review)}
                            </ReviewCard>
                        </li>
                    ))}
                </ul>
            )}
            {(page > 1 || totalPages > 1) && (
                <nav
                    aria-label={t('admin-tabs.reviews')}
                    className="flex items-center justify-center gap-3"
                >
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={page === 1}
                        onClick={() => setPage(page - 1)}
                    >
                        {t('admin-pages.listingReviewReplies.pagination.previous')}
                    </Button>
                    {page <= totalPages && !reviews.isLoading && !reviews.isError && (
                        <span className="text-muted-foreground text-sm">
                            {t('admin-pages.listingReviewReplies.pagination.status', {
                                page,
                                total: totalPages
                            })}
                        </span>
                    )}
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={page >= totalPages}
                        onClick={() => setPage(page + 1)}
                    >
                        {t('admin-pages.listingReviewReplies.pagination.next')}
                    </Button>
                </nav>
            )}
        </section>
    );
}

function ReviewCard({
    review,
    moderate,
    children
}: {
    readonly review: Review;
    readonly moderate: ListingReviewsSectionProps<Review>['moderate'];
    readonly children?: ReactNode;
}) {
    const { t, locale } = useTranslations();
    const state = review.moderationState;
    const reasonField = useModerationReason({ resetKey: state });
    const decisions = [
        { value: 'APPROVED', label: 'admin-pages.listingReviews.approve', variant: 'default' },
        { value: 'REJECTED', label: 'admin-pages.listingReviews.reject', variant: 'destructive' }
    ] as const;

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                    {review.reviewerName ?? t('admin-pages.listingReviewReplies.anonymousReviewer')}
                    <span className="text-muted-foreground text-sm">
                        {formatNumber({ value: review.overallRating, locale })} ★
                    </span>
                    <Badge variant="outline">{t(statusKeys[state])}</Badge>
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
                {review.title && <p className="font-medium text-sm">{review.title}</p>}
                {review.content && <p className="whitespace-pre-wrap text-sm">{review.content}</p>}
                {children}
                {state === 'REJECTED' && review.moderationReason && (
                    <p className="text-muted-foreground text-sm">
                        {t('admin-pages.listingReviewReplies.reasonLabel')}:{' '}
                        {review.moderationReason}
                    </p>
                )}
                <div className="flex flex-wrap items-start gap-2">
                    <ModerationReasonInput
                        disabled={moderate.isPending}
                        field={reasonField}
                        label={t('admin-pages.listingReviewReplies.reasonAria')}
                        maxLength={1000}
                        placeholder={t('admin-pages.listingReviewReplies.reasonPlaceholder')}
                    />
                    {decisions.map(({ value, label, variant }) => (
                        <Button
                            key={value}
                            size="sm"
                            variant={variant}
                            disabled={moderate.isPending || state === value}
                            onClick={() => {
                                const input = reasonField.decide(value);
                                if (input) moderate.mutate({ reviewId: review.id, ...input });
                            }}
                        >
                            {t(label)}
                        </Button>
                    ))}
                </div>
            </CardContent>
        </Card>
    );
}
