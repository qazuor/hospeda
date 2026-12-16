/**
 * @file ListingReviewCard.client.tsx
 * @description One received review of a venue or experience and its reply area
 * (HOS-2707): write, edit and delete the reply, with the plan upsell when the plan
 * does not sell `respond_reviews`. Split from `ListingReviewsPanel.client.tsx` to
 * keep both files under the size limit.
 */

import { useState } from 'react';
import {
    Alert,
    Avatar,
    Button,
    LinkButton,
    RatingStars,
    StatusPill,
    Textarea,
    useConfirm
} from '@/components/account/ui';
import type {
    ListingOwnerReceivedReviewsPage,
    ListingReceivedReviewsPage,
    ListingReplyVertical
} from '@/lib/api/endpoints-protected-review-replies';
import { listingReviewRepliesApi } from '@/lib/api/endpoints-protected-review-replies';
import type { SupportedLocale } from '@/lib/i18n';
import { createT } from '@/lib/i18n';
import { ENTITY_PUBLIC_PATHS } from '@/lib/seo/entity-public-urls';
import { buildUrl } from '@/lib/urls';
import styles from './ReceivedReviewsPanel.module.css';

/** Mirrors `LISTING_REVIEW_REPLY_MAX` (@repo/schemas); declared locally so the island does not pull the schemas barrel. The API enforces it. */
const LISTING_REVIEW_REPLY_MAX = 1000;

/** Where an owner buys a plan that sells `respond_reviews`, per vertical. */
const PLANS_PATH: Readonly<Record<ListingReplyVertical, string>> = {
    venue: 'planes/comer-y-salir/precios',
    experience: 'planes/experiencias/precios'
};

/**
 * One review of the page. The owner-wide list (HOS-3050) also names the listing
 * each review is on; the per-listing list does not, because the page already does.
 */
export type ListingReviewItem = ListingReceivedReviewsPage['items'][number] &
    Partial<
        Pick<
            ListingOwnerReceivedReviewsPage['items'][number],
            'listingId' | 'listingName' | 'listingSlug'
        >
    >;
/** The live reply of a review. */
export type ListingReviewReplyItem = NonNullable<ListingReviewItem['reply']>;

/** Maps a failed reply write to the translated message the owner reads. */
function replyErrorKey({
    status,
    code
}: {
    readonly status: number;
    readonly code?: string;
}): string {
    if (code === 'ENTITLEMENT_REQUIRED') return 'account.receivedReviews.errors.noEntitlement';
    if (code === 'ALREADY_EXISTS') return 'account.receivedReviews.errors.alreadyReplied';
    if (status === 404) return 'account.receivedReviews.errors.notFound';
    return 'account.receivedReviews.errors.generic';
}

function formatDate(iso: string | Date, locale: SupportedLocale): string {
    const map: Record<SupportedLocale, string> = { es: 'es-AR', en: 'en-US', pt: 'pt-BR' };
    return new Date(iso).toLocaleDateString(map[locale], {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
    });
}

/** Props of {@link ListingReviewCard}. */
export interface ListingReviewCardProps {
    readonly review: ListingReviewItem;
    readonly locale: SupportedLocale;
    readonly vertical: ListingReplyVertical;
    readonly listingId: string;
    readonly canRespond: boolean;
    readonly onReplyChange: (input: {
        reviewId: string;
        reply: ListingReviewReplyItem | null;
    }) => void;
}

/** One received review and its reply area. */
export function ListingReviewCard({
    review,
    locale,
    vertical,
    listingId,
    canRespond,
    onReplyChange
}: ListingReviewCardProps) {
    const t = createT(locale);
    const { confirm: askConfirm, confirmDialog } = useConfirm({ locale });
    const [mode, setMode] = useState<'idle' | 'composing'>('idle');
    const [draft, setDraft] = useState('');
    const [busy, setBusy] = useState(false);
    const [errorKey, setErrorKey] = useState<string | null>(null);
    const reply = review.reply;
    const reviewer = review.reviewerName ?? t('account.listingReviews.anonymous');

    const startComposing = () => {
        setDraft(reply?.content ?? '');
        setErrorKey(null);
        setMode('composing');
    };

    const submit = async () => {
        const content = draft.trim();
        if (content.length === 0) {
            setErrorKey('account.receivedReviews.errors.required');
            return;
        }
        if (content.length > LISTING_REVIEW_REPLY_MAX) {
            setErrorKey('account.receivedReviews.errors.tooLong');
            return;
        }
        setBusy(true);
        setErrorKey(null);
        const args = { vertical, listingId, reviewId: review.id, content };
        const result = reply
            ? await listingReviewRepliesApi.update(args)
            : await listingReviewRepliesApi.create(args);
        setBusy(false);
        if (!result.ok) {
            setErrorKey(replyErrorKey(result.error));
            return;
        }
        onReplyChange({ reviewId: review.id, reply: result.data });
        setMode('idle');
    };

    const remove = async () => {
        await askConfirm({
            title: t('account.receivedReviews.delete'),
            description: t('account.receivedReviews.deleteConfirm'),
            confirmLabel: t('account.receivedReviews.delete'),
            onConfirm: async () => {
                setBusy(true);
                const result = await listingReviewRepliesApi.remove({
                    vertical,
                    listingId,
                    reviewId: review.id
                });
                setBusy(false);
                if (!result.ok) {
                    setErrorKey(replyErrorKey(result.error));
                    throw new Error('reply-delete-failed');
                }
                onReplyChange({ reviewId: review.id, reply: null });
            }
        });
    };

    return (
        <article
            className={styles.card}
            data-testid="received-review"
        >
            <header className={styles.header}>
                <Avatar
                    name={reviewer}
                    decorative
                />
                <div className={styles.headerText}>
                    <span className={styles.reviewer}>{reviewer}</span>
                    <span className={styles.meta}>
                        {review.listingName ? (
                            <>
                                <a
                                    className={styles.listingLink}
                                    href={buildUrl({
                                        locale,
                                        path: ENTITY_PUBLIC_PATHS[vertical](
                                            encodeURIComponent(review.listingSlug ?? '')
                                        )
                                    })}
                                >
                                    {review.listingName}
                                </a>
                                <span aria-hidden="true"> · </span>
                            </>
                        ) : null}
                        <time dateTime={new Date(review.createdAt).toISOString()}>
                            {formatDate(review.createdAt, locale)}
                        </time>
                        {/* The list only holds approved, active reviews: the one status is «Publicada». */}
                        <span aria-hidden="true"> · </span>
                        <StatusPill tone="success">
                            {t('account.listingReviews.statusPublished')}
                        </StatusPill>
                    </span>
                </div>
                <RatingStars
                    value={review.averageRating}
                    showValue
                    label={t('account.receivedReviews.ratingAria', undefined, {
                        value: review.averageRating,
                        max: 5
                    })}
                />
            </header>
            {review.title ? <strong className={styles.title}>{review.title}</strong> : null}
            {review.content ? <p className={styles.content}>{review.content}</p> : null}

            {reply && mode === 'idle' ? (
                <div className={styles.reply}>
                    <p className={styles.replyLabel}>
                        {t('account.receivedReviews.replyLabel')}
                        {reply.editedAt ? (
                            <span className={styles.edited}>
                                {' '}
                                · {t('account.receivedReviews.edited')}
                            </span>
                        ) : null}
                    </p>
                    <p className={styles.replyText}>{reply.content}</p>
                    {reply.moderationState === 'PENDING' ? (
                        <Alert
                            tone="info"
                            locale={locale}
                        >
                            {t('account.receivedReviews.pendingNotice')}
                        </Alert>
                    ) : null}
                    {reply.moderationState === 'REJECTED' ? (
                        <Alert
                            tone="warning"
                            locale={locale}
                        >
                            {t('account.receivedReviews.hiddenNotice')}
                        </Alert>
                    ) : null}
                    {errorKey ? (
                        <Alert
                            tone="danger"
                            locale={locale}
                        >
                            {t(errorKey)}
                        </Alert>
                    ) : null}
                    <div className={styles.actions}>
                        {/* Delete needs no plan: a downgraded owner can still take their reply down. */}
                        {!canRespond || reply.moderationState === 'REJECTED' ? null : (
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={startComposing}
                                disabled={busy}
                            >
                                {t('account.receivedReviews.edit')}
                            </Button>
                        )}
                        <Button
                            variant="danger-ghost"
                            size="sm"
                            onClick={() => void remove()}
                            disabled={busy}
                        >
                            {t('account.receivedReviews.delete')}
                        </Button>
                    </div>
                </div>
            ) : null}

            {mode === 'composing' ? (
                <form
                    className={styles.reply}
                    onSubmit={(event) => {
                        event.preventDefault();
                        void submit();
                    }}
                >
                    <label
                        className={styles.replyLabel}
                        htmlFor={`reply-${review.id}`}
                    >
                        {t('account.receivedReviews.replyLabel')}
                    </label>
                    <Textarea
                        id={`reply-${review.id}`}
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        placeholder={t('account.receivedReviews.replyPlaceholder')}
                        limit={LISTING_REVIEW_REPLY_MAX}
                        locale={locale}
                        rows={4}
                        invalid={errorKey !== null}
                    />
                    {errorKey ? (
                        <Alert
                            tone="danger"
                            locale={locale}
                        >
                            {t(errorKey, undefined, { max: LISTING_REVIEW_REPLY_MAX })}
                        </Alert>
                    ) : null}
                    <div className={styles.actions}>
                        <Button
                            type="submit"
                            size="sm"
                            loading={busy}
                        >
                            {busy
                                ? t('account.receivedReviews.saving')
                                : t(
                                      reply
                                          ? 'account.receivedReviews.save'
                                          : 'account.receivedReviews.publish'
                                  )}
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setMode('idle')}
                            disabled={busy}
                        >
                            {t('account.receivedReviews.cancel')}
                        </Button>
                    </div>
                </form>
            ) : null}

            {!reply && mode === 'idle' ? (
                canRespond ? (
                    <div className={styles.actions}>
                        <Button
                            size="sm"
                            onClick={startComposing}
                        >
                            {t('account.receivedReviews.respond')}
                        </Button>
                    </div>
                ) : (
                    <Alert
                        tone="info"
                        locale={locale}
                        title={t('account.receivedReviews.upsell.title')}
                        action={
                            <LinkButton
                                href={buildUrl({ locale, path: PLANS_PATH[vertical] })}
                                variant="secondary"
                            >
                                {t('account.receivedReviews.upsell.cta')}
                            </LinkButton>
                        }
                    >
                        {t('account.receivedReviews.upsell.body')}
                    </Alert>
                )
            ) : null}
            {confirmDialog}
        </article>
    );
}
