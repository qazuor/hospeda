/**
 * Shared owner-reply moderation for accommodation, venue and experience reviews.
 */

import type { TranslationKey } from '@repo/i18n';
import type { AccommodationReviewReplyAdminItem } from '@repo/schemas';
import { type ReactNode, useState } from 'react';
import { ModerationReasonInput } from '@/components/moderation/ModerationReasonInput';
import { Button } from '@/components/ui/button';
import type {
    ModerateAccommodationReviewReplyInput,
    ModerationDecision,
    ModerationStateFilter,
    ReplyModerationPaginationMeta
} from '@/hooks/use-accommodation-review-reply-moderation';
import { useModerationReason } from '@/hooks/use-moderation-reason';
import { useTranslations } from '@/hooks/use-translations';
import { translateRefusalReason } from '@/lib/errors';

const PAGE_SIZE = 20;

type QueueFilter = 'ALL' | ModerationStateFilter;

const FILTER_OPTIONS: readonly QueueFilter[] = ['ALL', 'PENDING', 'APPROVED', 'REJECTED'];

/** Filter and pagination state for the reply section on a listing detail page. */
export function useReviewRepliesSectionState() {
    const [filter, setFilter] = useState<QueueFilter>('ALL');
    const [page, setPage] = useState(1);
    return {
        filters: {
            page,
            pageSize: PAGE_SIZE,
            moderationState: filter === 'ALL' ? undefined : filter
        },
        filter,
        onFilterChange: (next: QueueFilter) => {
            setFilter(next);
            setPage(1);
        },
        page,
        onPageChange: setPage
    };
}

type ReplyCopy = 'admin-pages.accommodations.reviews.replies' | 'admin-pages.listingReviewReplies';
type ReplyCopyKey<T = TranslationKey> = T extends `${ReplyCopy}.${infer Key}` ? Key : never;
type ReplyRow = Pick<
    AccommodationReviewReplyAdminItem,
    | 'id'
    | 'content'
    | 'moderationState'
    | 'moderationReason'
    | 'reviewerName'
    | 'reviewTitle'
    | 'reviewContent'
    | 'reviewAverageRating'
>;

function useReplyCopy(copy: ReplyCopy) {
    const { t } = useTranslations();
    return (key: ReplyCopyKey, options?: Record<string, string>) => t(`${copy}.${key}`, options);
}

interface ReviewRepliesSectionProps<TRow extends ReplyRow> {
    readonly copy: ReplyCopy;
    readonly page: number;
    readonly onPageChange: (page: number) => void;
    readonly filter?: QueueFilter;
    readonly onFilterChange?: (filter: QueueFilter) => void;
    readonly heading?: string;
    readonly renderRowContext?: (reply: TRow) => ReactNode;
    readonly query: {
        readonly data?: {
            readonly items: readonly TRow[];
            readonly pagination: ReplyModerationPaginationMeta;
        };
        readonly isLoading: boolean;
        readonly error: unknown;
    };
    readonly moderate: {
        readonly error?: unknown;
        readonly isError: boolean;
        readonly mutate: (
            input: ModerateAccommodationReviewReplyInput,
            options: { onSettled: () => void }
        ) => void;
    };
}

/** Renders a page of replies and the moderation actions supplied by its caller. */
export function ReviewRepliesSection<TRow extends ReplyRow>({
    copy,
    page,
    onPageChange,
    filter,
    onFilterChange,
    heading,
    renderRowContext,
    query,
    moderate
}: ReviewRepliesSectionProps<TRow>) {
    const { t: translate } = useTranslations();
    const t = useReplyCopy(copy);
    const [decidingId, setDecidingId] = useState<string | null>(null);
    const { data, isLoading, error } = query;
    const items = data?.items ?? [];
    const pagination = data?.pagination;

    function decide(id: string, input: { decision: ModerationDecision; reason?: string }) {
        setDecidingId(id);
        moderate.mutate(
            { id, ...input },
            {
                onSettled: () => setDecidingId(null)
            }
        );
    }

    function filterLabel(option: QueueFilter): string {
        switch (option) {
            case 'PENDING':
                return t('filterPending');
            case 'APPROVED':
                return t('filterApproved');
            case 'REJECTED':
                return t('filterRejected');
            default:
                return t('filterAll');
        }
    }

    return (
        <section className="space-y-3 rounded-lg border bg-card p-6">
            <div>
                <h2 className="font-semibold text-lg">{heading ?? t('title')}</h2>
                {onFilterChange && <p className="text-muted-foreground text-sm">{t('help')}</p>}
            </div>

            {onFilterChange && (
                <label className="flex items-center gap-2 text-sm">
                    <span className="text-muted-foreground">{t('filterLabel')}</span>
                    <select
                        className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
                        onChange={(event) => {
                            const value = FILTER_OPTIONS.find(
                                (option) => option === event.target.value
                            );
                            if (value) onFilterChange(value);
                        }}
                        value={filter}
                    >
                        {FILTER_OPTIONS.map((option) => (
                            <option
                                key={option}
                                value={option}
                            >
                                {filterLabel(option)}
                            </option>
                        ))}
                    </select>
                </label>
            )}

            {error ? (
                <p
                    className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm"
                    role="alert"
                >
                    {t('loadError')}
                </p>
            ) : null}

            {moderate.isError ? (
                <p
                    className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm"
                    role="alert"
                >
                    {translateRefusalReason({
                        error: moderate.error,
                        t: translate,
                        fallback: t('moderateError')
                    })}
                </p>
            ) : null}

            {isLoading ? (
                <p className="text-muted-foreground text-sm">{translate('common.loading')}</p>
            ) : items.length === 0 && !error ? (
                <p className="rounded-md border border-dashed p-6 text-center text-muted-foreground text-sm">
                    {t('empty')}
                </p>
            ) : (
                <ul className="space-y-3">
                    {items.map((reply) => (
                        <ReplyModerationRow
                            key={reply.id}
                            copy={copy}
                            context={renderRowContext?.(reply)}
                            onDecide={(input) => decide(reply.id, input)}
                            reply={reply}
                            submitting={decidingId === reply.id}
                        />
                    ))}
                </ul>
            )}

            {pagination && pagination.totalPages > 1 ? (
                <nav className="flex items-center justify-center gap-3">
                    <Button
                        disabled={page <= 1}
                        onClick={() => onPageChange(page - 1)}
                        size="sm"
                        variant="outline"
                    >
                        {t('pagination.previous')}
                    </Button>
                    <span className="text-muted-foreground text-sm">
                        {t('pagination.status', {
                            page: String(pagination.page),
                            total: String(pagination.totalPages)
                        })}
                    </span>
                    <Button
                        disabled={page >= pagination.totalPages}
                        onClick={() => onPageChange(page + 1)}
                        size="sm"
                        variant="outline"
                    >
                        {t('pagination.next')}
                    </Button>
                </nav>
            ) : null}
        </section>
    );
}

/** The state badge for one reply. */
function ModerationStateBadge({
    state,
    t
}: {
    readonly state: string;
    readonly t: ReturnType<typeof useReplyCopy>;
}) {
    const label =
        state === 'APPROVED'
            ? t('stateApproved')
            : state === 'REJECTED'
              ? t('stateRejected')
              : t('statePending');

    return <span className="rounded-full border px-2 py-0.5 text-xs">{label}</span>;
}

interface ReplyModerationRowProps {
    readonly copy: ReplyCopy;
    readonly context?: ReactNode;
    readonly reply: ReplyRow;
    readonly submitting: boolean;
    readonly onDecide: (input: { decision: ModerationDecision; reason?: string }) => void;
}

/**
 * One reply row with its review context and the approve/reject controls.
 *
 * @param props - The reply, whether a decision is in flight, and the callback.
 * @returns The row element.
 */
function ReplyModerationRow({
    copy,
    context,
    reply,
    submitting,
    onDecide
}: ReplyModerationRowProps) {
    const t = useReplyCopy(copy);
    const reasonField = useModerationReason({ resetKey: reply.moderationState });

    function handleDecision(decision: ModerationDecision) {
        const input = reasonField.decide(decision);
        if (input) onDecide(input);
    }

    const reviewText = reply.reviewTitle ?? reply.reviewContent;

    return (
        <li className="space-y-2 rounded-md border p-4">
            <div className="flex flex-wrap items-center gap-2">
                <ModerationStateBadge
                    state={reply.moderationState}
                    t={t}
                />
                <span className="text-muted-foreground text-xs">
                    {reply.reviewerName ?? t('anonymousReviewer')}
                </span>
                <span className="text-muted-foreground text-xs">
                    {reply.reviewAverageRating.toFixed(1)} ★
                </span>
                {context}
            </div>

            <p className="text-muted-foreground text-sm">{reviewText ?? t('noReviewText')}</p>

            <p className="text-sm">{reply.content}</p>

            {reply.moderationState === 'REJECTED' && reply.moderationReason ? (
                <p className="text-muted-foreground text-xs">
                    {t('reasonLabel')}: {reply.moderationReason}
                </p>
            ) : null}

            <div className="flex flex-col gap-2 md:flex-row md:items-start">
                <ModerationReasonInput
                    disabled={submitting}
                    field={reasonField}
                    label={t('reasonAria')}
                    placeholder={t('reasonPlaceholder')}
                />
                <div className="flex gap-2">
                    <Button
                        disabled={submitting || reply.moderationState === 'APPROVED'}
                        onClick={() => handleDecision('APPROVED')}
                        size="sm"
                        variant="default"
                    >
                        {t('approve')}
                    </Button>
                    <Button
                        disabled={submitting || reply.moderationState === 'REJECTED'}
                        onClick={() => handleDecision('REJECTED')}
                        size="sm"
                        variant="destructive"
                    >
                        {t('reject')}
                    </Button>
                </div>
            </div>
        </li>
    );
}
