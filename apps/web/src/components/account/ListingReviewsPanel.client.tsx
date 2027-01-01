/**
 * @file ListingReviewsPanel.client.tsx
 * @description React island of the received-reviews pages of venues and
 * experiences, with the filter «Sin responder» and the controls to answer them:
 * `/mi-cuenta/comercio/{vertical}/{id}/resenas/` (HOS-2707) lists the reviews of
 * ONE listing, and `/mi-cuenta/comercio/{vertical}/resenas/` (HOS-3050) those of
 * ALL the owner's listings of the vertical, each naming the listing it is on.
 * Omitting `listingId` selects the second.
 *
 * Same behaviour as the accommodation panel (`ReceivedReviewsPanel`): a review
 * holds ONE reply; write it, edit it (it is marked «editada» and passes the
 * content filter again) or delete it. The reply publishes at once; when the
 * filter held it (PENDING) or an admin hid it (REJECTED) the owner sees a
 * notice, because the public page does not show it. It shares that panel's
 * strings (`account.receivedReviews.*`) and stylesheet; only the data source is
 * different (`listingReviewRepliesApi`), so the accommodation flow is untouched.
 *
 * The plan gate is `canRespond`: without `respond_reviews` the reply controls
 * are replaced by an upsell. The write routes enforce it too.
 *
 * Hydration: caller must use `client:load`.
 */

import { StarIcon } from '@repo/icons';
import { useCallback, useEffect, useState } from 'react';
import {
    Alert,
    AsyncRegion,
    type AsyncResult,
    DataList,
    EmptyState,
    ErrorState,
    FilterChips,
    Pagination,
    Section,
    Skeleton
} from '@/components/account/ui';
import type { ListingReplyVertical } from '@/lib/api/endpoints-protected-review-replies';
import { listingReviewRepliesApi } from '@/lib/api/endpoints-protected-review-replies';
import type { SupportedLocale } from '@/lib/i18n';
import { createT, createTranslations } from '@/lib/i18n';
import {
    ListingReviewCard,
    type ListingReviewItem,
    type ListingReviewReplyItem
} from './ListingReviewCard.client';
import reviewStyles from './ReceivedReviewsPanel.module.css';

const PAGE_SIZE = 10;
/** Same help article as the accommodation panel: it explains how replying works. */
const HELP_ID = 'section:reviews.received' as const;
/** The list filters of the panel. */
export type ListingReviewsFilter = 'all' | 'unanswered';
type Filter = ListingReviewsFilter;

/** What the panel renders: one page of reviews, with or without the listing each is on. */
interface ReviewsPage {
    readonly items: readonly ListingReviewItem[];
    readonly total: number;
    readonly canRespond: boolean;
}

/** Props of {@link ListingReviewsPanel}. */
export interface ListingReviewsPanelProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** `venue` or `experience`. */
    readonly vertical: ListingReplyVertical;
    /**
     * The owner's listing whose reviews are shown. Absent: the panel lists the
     * reviews of ALL the owner's listings of the vertical (HOS-3050), each review
     * naming the listing it is on.
     */
    readonly listingId?: string;
    /**
     * Filter the list opens with. The account-wide page derives it from
     * `?filtro=sin-responder` (the «reseñas por responder» pending item links there,
     * HOS-3117). Defaults to `all`.
     */
    readonly initialFilter?: ListingReviewsFilter;
}

/**
 * Reads one page of reviews: one listing's when `listingId` is given, else every
 * listing of the vertical the owner has (HOS-3050).
 */
function fetchReviewsPage({
    vertical,
    listingId,
    page,
    unanswered
}: {
    readonly vertical: ListingReplyVertical;
    readonly listingId: string | undefined;
    readonly page: number;
    readonly unanswered: boolean;
}) {
    const query = { vertical, page, pageSize: PAGE_SIZE, unanswered };
    return listingId
        ? listingReviewRepliesApi.listReceived({ ...query, listingId })
        : listingReviewRepliesApi.listReceivedByOwner(query);
}

/** Received reviews of one venue or experience (or of all of them), with the reply controls. */
export function ListingReviewsPanel({
    locale,
    vertical,
    listingId,
    initialFilter = 'all'
}: ListingReviewsPanelProps) {
    const t = createT(locale);
    const { tPlural } = createTranslations(locale);
    const [filter, setFilter] = useState<Filter>(initialFilter);
    const [page, setPage] = useState(1);
    const [state, setState] = useState<AsyncResult<ReviewsPage>>({
        status: 'loading'
    });
    const [publishedNotice, setPublishedNotice] = useState(false);

    const load = useCallback(async () => {
        setState({ status: 'loading' });
        const result = await fetchReviewsPage({
            vertical,
            listingId,
            page,
            unanswered: filter === 'unanswered'
        });
        if (!result.ok) {
            setState({ status: 'error', retry: () => void load() });
            return;
        }
        setState(
            result.data.items.length === 0
                ? { status: 'empty' }
                : { status: 'ready', data: result.data }
        );
    }, [vertical, listingId, filter, page]);

    useEffect(() => {
        void load();
    }, [load]);

    /**
     * Applies a reply change without refetching the page. Under the «Sin responder»
     * filter a newly created reply takes its review out of the list and the owner
     * is told it was published; otherwise the reply is replaced in place.
     */
    const setReply = (input: { reviewId: string; reply: ListingReviewReplyItem | null }) => {
        if (state.status !== 'ready') return;
        const { data } = state;
        const previous = data.items.find((item) => item.id === input.reviewId);
        if (filter === 'unanswered' && input.reply && previous && !previous.reply) {
            const items = data.items.filter((item) => item.id !== input.reviewId);
            const total = Math.max(0, data.total - 1);
            setPublishedNotice(true);
            if (items.length > 0) {
                setState({ status: 'ready', data: { ...data, items, total } });
            } else if (total === 0) {
                setState({ status: 'empty' });
            } else if (page > 1) {
                setPage(page - 1);
            } else {
                void load();
            }
            return;
        }
        setState({
            status: 'ready',
            data: {
                ...data,
                items: data.items.map((item) =>
                    item.id === input.reviewId ? { ...item, reply: input.reply } : item
                )
            }
        });
    };

    return (
        <Section
            title=""
            ariaLabel={t('account.listingReviews.sectionTitle')}
            description={
                state.status === 'ready'
                    ? tPlural('account.receivedReviews.total', state.data.total, {
                          count: state.data.total
                      })
                    : undefined
            }
            helpId={HELP_ID}
        >
            {/* The page title already names the list; the h2 stays for the heading order. */}
            <h2 className="sr-only">{t('account.listingReviews.sectionTitle')}</h2>
            <FilterChips
                label={t('account.receivedReviews.filterLabel')}
                value={filter}
                onChange={(next) => {
                    setFilter((next as Filter | null) ?? 'all');
                    setPage(1);
                    setPublishedNotice(false);
                }}
                items={[
                    {
                        value: 'all',
                        label: t('account.receivedReviews.filterAll'),
                        exclusive: true
                    },
                    {
                        value: 'unanswered',
                        label: t('account.receivedReviews.filterUnanswered'),
                        exclusive: true
                    }
                ]}
            />
            {publishedNotice ? (
                <Alert
                    tone="success"
                    locale={locale}
                >
                    {t('account.receivedReviews.publishedNotice')}
                </Alert>
            ) : null}
            <AsyncRegion
                state={state}
                loading={() => (
                    <Skeleton
                        locale={locale}
                        lines={4}
                    />
                )}
                error={({ retry }) => (
                    <ErrorState
                        locale={locale}
                        onRetry={retry}
                        title={t('account.listingReviews.errorTitle')}
                        description={t('account.listingReviews.errorDescription')}
                    />
                )}
                empty={() => (
                    <EmptyState
                        icon={
                            <StarIcon
                                size={28}
                                aria-hidden={true}
                            />
                        }
                        title={t(
                            filter === 'unanswered'
                                ? 'account.receivedReviews.emptyUnansweredTitle'
                                : 'account.receivedReviews.emptyTitle'
                        )}
                        description={t(
                            filter === 'unanswered'
                                ? 'account.receivedReviews.emptyUnanswered'
                                : listingId
                                  ? 'account.listingReviews.empty'
                                  : 'account.listingReviews.emptyAll'
                        )}
                    />
                )}
                locked={() => null}
                ready={(data) => {
                    const pageCount = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
                    return (
                        <>
                            <DataList
                                className={reviewStyles.cardList}
                                label={t('account.receivedReviews.listLabel')}
                            >
                                {data.items.map((review) => (
                                    <ListingReviewCard
                                        key={review.id}
                                        review={review}
                                        locale={locale}
                                        vertical={vertical}
                                        listingId={review.listingId ?? listingId ?? ''}
                                        canRespond={data.canRespond}
                                        onReplyChange={setReply}
                                    />
                                ))}
                            </DataList>
                            {pageCount > 1 && (
                                <Pagination
                                    page={page}
                                    pageCount={pageCount}
                                    onPageChange={(next) => {
                                        setPage(next);
                                        setPublishedNotice(false);
                                    }}
                                    locale={locale}
                                />
                            )}
                        </>
                    );
                }}
            />
        </Section>
    );
}
