/**
 * @file ListingReviewsPanel.client.tsx
 * @description React island of `/mi-cuenta/comercio/{vertical}/{id}/resenas/`
 * (HOS-2707): the reviews received on ONE venue or experience of the owner, with
 * the filter «Sin responder» and the controls to answer them.
 *
 * Same behaviour as the accommodation panel (`ReceivedReviewsPanel`): a review
 * holds ONE reply; write it, edit it (it is marked «editada» and passes the
 * content filter again) or delete it. The reply publishes at once; when the
 * filter held it (PENDING) or an admin hid it (REJECTED) the owner sees a
 * notice, because the public page does not show it. It shares that panel's
 * strings (`account.receivedReviews.*`) and stylesheet; only the data source is
 * different (one listing, `listingReviewRepliesApi`), so the accommodation flow
 * is untouched. The cross-vertical panel is HOS-3050.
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
import type {
    ListingReceivedReviewsPage,
    ListingReplyVertical
} from '@/lib/api/endpoints-protected-review-replies';
import { listingReviewRepliesApi } from '@/lib/api/endpoints-protected-review-replies';
import type { SupportedLocale } from '@/lib/i18n';
import { createT, createTranslations } from '@/lib/i18n';
import { ListingReviewCard, type ListingReviewReplyItem } from './ListingReviewCard.client';

const PAGE_SIZE = 10;
/** Same help article as the accommodation panel: it explains how replying works. */
const HELP_ID = 'section:reviews.received' as const;
type Filter = 'all' | 'unanswered';

/** Props of {@link ListingReviewsPanel}. */
export interface ListingReviewsPanelProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** `venue` or `experience`. */
    readonly vertical: ListingReplyVertical;
    /** The owner's listing whose reviews are shown. */
    readonly listingId: string;
}

/** Received reviews of one venue or experience, with the reply controls. */
export function ListingReviewsPanel({ locale, vertical, listingId }: ListingReviewsPanelProps) {
    const t = createT(locale);
    const { tPlural } = createTranslations(locale);
    const [filter, setFilter] = useState<Filter>('all');
    const [page, setPage] = useState(1);
    const [state, setState] = useState<AsyncResult<ListingReceivedReviewsPage>>({
        status: 'loading'
    });
    const [publishedNotice, setPublishedNotice] = useState(false);

    const load = useCallback(async () => {
        setState({ status: 'loading' });
        const result = await listingReviewRepliesApi.listReceived({
            vertical,
            listingId,
            page,
            pageSize: PAGE_SIZE,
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
            title={t('account.listingReviews.sectionTitle')}
            description={
                state.status === 'ready'
                    ? tPlural('account.receivedReviews.total', state.data.total, {
                          count: state.data.total
                      })
                    : undefined
            }
            helpId={HELP_ID}
        >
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
                                : 'account.listingReviews.empty'
                        )}
                    />
                )}
                locked={() => null}
                ready={(data) => {
                    const pageCount = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
                    return (
                        <>
                            <DataList label={t('account.receivedReviews.listLabel')}>
                                {data.items.map((review) => (
                                    <ListingReviewCard
                                        key={review.id}
                                        review={review}
                                        locale={locale}
                                        vertical={vertical}
                                        listingId={listingId}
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
