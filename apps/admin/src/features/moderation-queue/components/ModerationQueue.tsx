/**
 * @file ModerationQueue.tsx
 * @description The one piece to decide over something pending: photos, videos and reviews.
 * It draws the cards, the reject dialog, the pages and the result, and moves the focus
 * along. It knows no entity (HOS-4154).
 */

import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import type {
    ModerationDecisionInput,
    ModerationNotice,
    ModerationOutcome,
    ModerationQueueItem,
    ModerationQueueStatus,
    ModerationQueueTexts
} from '../types';
import { RejectReasonDialog } from './RejectReasonDialog';

/** Props for {@link ModerationQueue}. */
export interface ModerationQueueProps<TItem extends ModerationQueueItem> {
    readonly items: readonly TItem[];
    /** Real total of the queue, not only of this page. */
    readonly total: number;
    readonly page: number;
    readonly pageSize: number;
    readonly status: ModerationQueueStatus;
    /** Whether `items` is still the previous page (`isPlaceholderData`). */
    readonly isPageLoading?: boolean;
    /** Read-only operators can inspect the queue without decision controls. */
    readonly canDecide?: boolean;
    readonly canApproveItem?: (item: TItem) => boolean;
    readonly canRejectItem?: (item: TItem) => boolean;
    /** Items whose decision is in flight: only their buttons are disabled. */
    readonly busyIds: ReadonlySet<string>;
    /** Result of the last decision. */
    readonly notice: ModerationNotice | null;
    readonly failureMessage?: string;
    readonly texts: ModerationQueueTexts;
    /** Shown under the empty title, for example «Ver todas» when a filter is on. */
    readonly emptyAction?: ReactNode;
    readonly renderItem: (item: TItem) => ReactNode;
    /** Short name of the item, to tell its buttons apart. */
    readonly getItemLabel: (item: TItem) => string;
    /** Subject named in the rejection dialog title. Defaults to the item label. */
    readonly getRejectSubject?: (item: TItem) => string;
    readonly approvalWarning?: (item: TItem) => string | undefined;
    readonly onDecide: (input: ModerationDecisionInput<TItem>) => Promise<ModerationOutcome>;
    readonly onPageChange: (page: number) => void;
    readonly onRetry: () => void;
}

/** The place in the list that the next focus goes to. */
interface FocusTarget {
    readonly id: string;
    readonly index: number;
}

/**
 * Whether moving the focus takes it from nobody: it is lost with the card that left, or in
 * the dialog that is closing.
 */
function isFocusFree(): boolean {
    const { activeElement } = document;
    return (
        activeElement === null ||
        activeElement === document.body ||
        activeElement.closest('[role="dialog"]') !== null
    );
}

/**
 * Renders a moderation queue. `useModerationDecision` gives `onDecide`, `busyIds` and
 * `notice`.
 *
 * @param props - See {@link ModerationQueueProps}.
 * @returns The queue element.
 */
export function ModerationQueue<TItem extends ModerationQueueItem>({
    items,
    total,
    page,
    pageSize,
    status,
    isPageLoading = false,
    canDecide = true,
    canApproveItem,
    canRejectItem,
    busyIds,
    notice,
    failureMessage,
    texts,
    emptyAction,
    renderItem,
    getItemLabel,
    getRejectSubject,
    approvalWarning,
    onDecide,
    onPageChange,
    onRetry
}: ModerationQueueProps<TItem>) {
    const { t } = useTranslations();
    const titleRef = useRef<HTMLHeadingElement>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const focusTarget = useRef<FocusTarget | null>(null);
    const rejectButton = useRef<HTMLButtonElement | null>(null);
    // Kept after closing, so the title does not go blank while the dialog leaves.
    const [rejecting, setRejecting] = useState<TItem | null>(null);
    const [isRejectOpen, setIsRejectOpen] = useState(false);
    const [hasRejectFailed, setHasRejectFailed] = useState(false);
    const [approval, setApproval] = useState<{
        readonly item: TItem;
        readonly warning: string;
    } | null>(null);

    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const hasNoItems = status === 'empty' || (status === 'ready' && items.length === 0);
    // The last item of this page was resolved, but earlier pages still have some.
    const isPastTheEnd = hasNoItems && page > 1 && total > 0;
    const view: ModerationQueueStatus =
        hasNoItems && (isPastTheEnd || isPageLoading) ? 'loading' : hasNoItems ? 'empty' : status;

    useEffect(() => {
        if (!isPastTheEnd || isPageLoading) return;
        // The resolved card was the last one: its place is the end of the earlier page.
        if (focusTarget.current)
            focusTarget.current = { ...focusTarget.current, index: Number.POSITIVE_INFINITY };
        onPageChange(Math.min(page - 1, totalPages));
    }, [isPastTheEnd, isPageLoading, onPageChange, page, totalPages]);

    // Runs on every render on purpose: the resolved card leaves when the refresh arrives.
    useEffect(() => {
        const target = focusTarget.current;
        if (!target || view === 'loading' || isPageLoading || isRejectOpen) return;
        if (view === 'ready' && items.some(({ id }) => id === target.id)) return;
        focusTarget.current = null;
        if (view === 'error' || !isFocusFree()) return;
        if (view === 'empty') {
            titleRef.current?.focus();
            return;
        }
        const card = listRef.current?.children[Math.min(target.index, items.length - 1)];
        if (card instanceof HTMLElement) card.focus();
    });

    async function decide(input: ModerationDecisionInput<TItem>): Promise<ModerationOutcome> {
        const { id } = input.item;
        focusTarget.current = { id, index: items.findIndex((item) => item.id === id) };
        const outcome = await onDecide(input);
        if (outcome === 'failed' && focusTarget.current?.id === id) focusTarget.current = null;
        return outcome;
    }

    async function confirmReject(item: TItem, reason: string): Promise<void> {
        setHasRejectFailed(false);
        const outcome = await decide({ item, decision: 'REJECTED', reason });
        if (outcome === 'failed') setHasRejectFailed(true);
        else setIsRejectOpen(false);
    }

    return (
        <section className="space-y-4">
            {view === 'error' ? (
                <div
                    className="space-y-3"
                    role="alert"
                >
                    <h2 className="font-semibold text-lg">
                        {t('admin-pages.moderationDecision.loadError')}
                    </h2>
                    <Button
                        onClick={onRetry}
                        variant="outline"
                    >
                        {t('admin-pages.moderationDecision.retry')}
                    </Button>
                </div>
            ) : (
                <h2
                    className="font-semibold text-lg"
                    ref={titleRef}
                    tabIndex={-1}
                >
                    {view === 'loading'
                        ? t('admin-pages.moderationDecision.loading')
                        : view === 'empty'
                          ? texts.empty
                          : texts.heading}
                </h2>
            )}

            <p
                aria-live="polite"
                className="text-sm"
                role="status"
            >
                {/* The dialog shows its own failure, next to the reason. */}
                {notice === null || (notice === 'failed' && isRejectOpen)
                    ? null
                    : {
                          APPROVED: texts.approved,
                          REJECTED: texts.rejected,
                          conflict: t('admin-pages.moderationDecision.conflict'),
                          failed: failureMessage ?? t('admin-pages.moderationDecision.failed')
                      }[notice]}
            </p>

            {view === 'loading' ? <LoadingCards /> : null}
            {view === 'empty' ? emptyAction : null}

            {view === 'ready' ? (
                <>
                    {isPageLoading ? (
                        <p className="text-muted-foreground text-sm">
                            {t('admin-pages.moderationDecision.pageLoading')}
                        </p>
                    ) : null}
                    <ul
                        aria-busy={isPageLoading}
                        className="space-y-3"
                        ref={listRef}
                    >
                        {items.map((item) => (
                            <QueueCard
                                canApprove={canDecide && (canApproveItem?.(item) ?? true)}
                                canReject={canDecide && (canRejectItem?.(item) ?? true)}
                                disabled={isPageLoading || busyIds.has(item.id)}
                                key={item.id}
                                label={getItemLabel(item)}
                                onApprove={() => {
                                    const warning = approvalWarning?.(item);
                                    if (warning) setApproval({ item, warning });
                                    else
                                        void decide({
                                            item,
                                            decision: 'APPROVED',
                                            reason: undefined
                                        });
                                }}
                                onReject={(button) => {
                                    rejectButton.current = button;
                                    setHasRejectFailed(false);
                                    setRejecting(item);
                                    setIsRejectOpen(true);
                                }}
                            >
                                {renderItem(item)}
                            </QueueCard>
                        ))}
                    </ul>
                </>
            ) : null}

            {view === 'ready' && totalPages > 1 ? (
                <QueuePages
                    onPageChange={onPageChange}
                    page={page}
                    totalPages={totalPages}
                />
            ) : null}

            <AlertDialog
                open={approval !== null}
                onOpenChange={(open) => {
                    if (!open) setApproval(null);
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {approval &&
                                t('admin-pages.moderationDecision.approveItem', {
                                    item: getItemLabel(approval.item)
                                })}
                        </AlertDialogTitle>
                        <AlertDialogDescription>{approval?.warning}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>
                            {t('admin-pages.moderationDecision.cancel')}
                        </AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() => {
                                if (approval)
                                    void decide({
                                        item: approval.item,
                                        decision: 'APPROVED',
                                        reason: undefined
                                    });
                            }}
                        >
                            {t('admin-pages.moderationDecision.approve')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            <RejectReasonDialog
                failureMessage={failureMessage}
                hasFailed={hasRejectFailed}
                isPending={rejecting !== null && busyIds.has(rejecting.id)}
                onCancel={() => setIsRejectOpen(false)}
                onClosed={() => rejectButton.current?.focus()}
                onConfirm={(reason) => {
                    if (rejecting) void confirmReject(rejecting, reason);
                }}
                open={isRejectOpen}
                title={
                    rejecting
                        ? texts.rejectTitle((getRejectSubject ?? getItemLabel)(rejecting))
                        : ''
                }
            />
        </section>
    );
}

/** Three gray cards while the queue loads for the first time. */
function LoadingCards() {
    return (
        <div
            aria-hidden="true"
            className="space-y-3"
        >
            {['first', 'second', 'third'].map((card) => (
                <div
                    className="h-32 animate-pulse rounded-lg bg-muted"
                    key={card}
                />
            ))}
        </div>
    );
}

interface QueueCardProps {
    readonly canApprove: boolean;
    readonly canReject: boolean;
    readonly label: string;
    readonly disabled: boolean;
    readonly onApprove: () => void;
    readonly onReject: (button: HTMLButtonElement) => void;
    readonly children: ReactNode;
}

/** One pending item with its two decisions. It takes the focus when the previous one leaves. */
function QueueCard({
    label,
    disabled,
    onApprove,
    onReject,
    children,
    canApprove,
    canReject
}: QueueCardProps) {
    const { t } = useTranslations();

    return (
        <li
            aria-label={label}
            className="space-y-3 rounded-lg border bg-card p-4"
            tabIndex={-1}
        >
            {children}
            {canApprove || canReject ? (
                <div className="flex gap-2">
                    {canApprove ? (
                        <Button
                            aria-label={t('admin-pages.moderationDecision.approveItem', {
                                item: label
                            })}
                            disabled={disabled}
                            onClick={onApprove}
                            size="sm"
                        >
                            {t('admin-pages.moderationDecision.approve')}
                        </Button>
                    ) : null}
                    {canReject ? (
                        <Button
                            aria-label={t('admin-pages.moderationDecision.rejectItem', {
                                item: label
                            })}
                            disabled={disabled}
                            onClick={(event) => onReject(event.currentTarget)}
                            size="sm"
                            variant="destructive"
                        >
                            {t('admin-pages.moderationDecision.reject')}
                        </Button>
                    ) : null}
                </div>
            ) : null}
        </li>
    );
}

interface QueuePagesProps {
    readonly page: number;
    readonly totalPages: number;
    readonly onPageChange: (page: number) => void;
}

/** Previous and next page. */
function QueuePages({ page, totalPages, onPageChange }: QueuePagesProps) {
    const { t } = useTranslations();

    return (
        <nav
            aria-label={t('admin-pages.moderationDecision.pagination.label')}
            className="flex items-center justify-center gap-3"
        >
            <Button
                disabled={page <= 1}
                onClick={() => onPageChange(page - 1)}
                size="sm"
                variant="outline"
            >
                {t('admin-pages.moderationDecision.pagination.previous')}
            </Button>
            <span className="text-muted-foreground text-sm">
                {t('admin-pages.moderationDecision.pagination.status', { page, total: totalPages })}
            </span>
            <Button
                disabled={page >= totalPages}
                onClick={() => onPageChange(page + 1)}
                size="sm"
                variant="outline"
            >
                {t('admin-pages.moderationDecision.pagination.next')}
            </Button>
        </nav>
    );
}
