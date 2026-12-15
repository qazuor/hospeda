import type {
    ExperienceModel,
    ExperienceReviewModel,
    ExperienceReviewReplyModel,
    ListingReceivedReviewRow,
    VenueModel,
    VenueReviewModel,
    VenueReviewReplyModel
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { ListingReviewReply } from '@repo/schemas';
import { LifecycleStatusEnum, ModerationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { BaseService } from '../../base/base.service';
import { getRevalidationService } from '../../revalidation/revalidation-init.js';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import {
    isUniqueViolation,
    moderateReplyInputSchema,
    type PreparedListingReviewReply,
    REVIEW_NOT_FOUND_MESSAGE,
    receivedInputSchema,
    resolveListingReplyModerationState,
    reviewIdInputSchema,
    writeReplyInputSchema
} from './listingReviewReply.shared';

export type { PreparedListingReviewReply } from './listingReviewReply.shared';

const logger = createLogger('listing-review-reply');

/** The two verticals whose owners reply to reviews through this service. */
export type ListingReplyVertical = 'venue' | 'experience';

/** A review as the reply service reads it, whichever vertical it belongs to. */
export interface ReplyReviewRecord {
    readonly id: string;
    readonly listingId: string;
    readonly userId: string | null;
    readonly title: string | null;
    readonly content: string | null;
    readonly averageRating: number;
    readonly createdAt: Date;
    readonly deletedAt?: Date | null;
    readonly lifecycleState: string;
    readonly moderationState: string;
}

/** A listing as the reply service reads it. */
export interface ReplyListingRecord {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly ownerId: string;
    readonly deletedAt?: Date | null;
}

/** Everything that differs between the venue and the experience reply service. */
export interface ListingReplyAdapter {
    readonly vertical: ListingReplyVertical;
    readonly model: VenueReviewReplyModel | ExperienceReviewReplyModel;
    /** Reads one review, normalised to `ReplyReviewRecord`. */
    readonly findReview: (args: {
        readonly id: string;
        readonly tx?: ServiceContext['tx'];
    }) => Promise<ReplyReviewRecord | null>;
    /** Reads one listing, normalised to `ReplyListingRecord`. */
    readonly findListing: (args: {
        readonly id: string;
        readonly tx?: ServiceContext['tx'];
    }) => Promise<ReplyListingRecord | null>;
    /** Throws FORBIDDEN unless the actor may moderate replies of this vertical. */
    readonly checkCanModerate: (actor: Actor) => void;
}

/** Narrows the review models' rows to `ReplyReviewRecord`. */
export function toVenueReviewRecord(
    row: Awaited<ReturnType<VenueReviewModel['findById']>>
): ReplyReviewRecord | null {
    if (!row) return null;
    return {
        id: row.id,
        listingId: row.venueId,
        userId: row.userId ?? null,
        title: row.title ?? null,
        content: row.content ?? null,
        averageRating: Number(row.averageRating),
        createdAt: new Date(row.createdAt),
        deletedAt: row.deletedAt ?? null,
        lifecycleState: row.lifecycleState,
        moderationState: row.moderationState
    };
}

/** Narrows an experience review row to `ReplyReviewRecord`. */
export function toExperienceReviewRecord(
    row: Awaited<ReturnType<ExperienceReviewModel['findById']>>
): ReplyReviewRecord | null {
    if (!row) return null;
    return {
        id: row.id,
        listingId: row.experienceId,
        userId: row.userId ?? null,
        title: row.title ?? null,
        content: row.content ?? null,
        averageRating: Number(row.averageRating),
        createdAt: new Date(row.createdAt),
        deletedAt: row.deletedAt ?? null,
        lifecycleState: row.lifecycleState,
        moderationState: row.moderationState
    };
}

/** Narrows a venue or experience row to `ReplyListingRecord`. */
export function toListingRecord(
    row: Awaited<ReturnType<VenueModel['findById'] | ExperienceModel['findById']>>
): ReplyListingRecord | null {
    if (!row) return null;
    return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        ownerId: row.ownerId,
        deletedAt: row.deletedAt ?? null
    };
}

/**
 * Service for an owner's reply to a review of their venue or experience
 * (HOS-2707). Same behaviour as `AccommodationReviewReplyService` (HOS-2199);
 * the two verticals differ only by the {@link ListingReplyAdapter} they pass.
 *
 * Authorization has two layers. The API route runs `resolveListingAccess` with
 * the `respond_reviews` entitlement at step 6. This service re-derives OWNERSHIP
 * from the listing row and answers NOT_FOUND for every refusal (missing review,
 * hidden review, foreign listing), never FORBIDDEN, because a 403 would confirm
 * the review id exists.
 *
 * A reply is a right of response, not a thread: one LIVE reply per review
 * (partial unique index), publishes at once, re-checked by the content filter
 * on every write, soft-deletable, and answerable again after a delete.
 */
export abstract class ListingReviewReplyService extends BaseService {
    private readonly adapter: ListingReplyAdapter;

    protected constructor(config: ServiceConfig, entityName: string, adapter: ListingReplyAdapter) {
        super(config, entityName);
        this.adapter = adapter;
    }

    private get model(): VenueReviewReplyModel | ExperienceReviewReplyModel {
        return this.adapter.model;
    }

    /**
     * Writes the reply to a review of the actor's own listing.
     *
     * @param input.listingId - The listing the review is on (from the URL).
     * @param input.reviewId - The review being answered.
     * @param input.content - The reply text.
     * @param input.actor - The listing owner.
     * @returns The created reply. `moderationState` is PENDING when the filter flagged it.
     */
    public async respond(
        input: {
            readonly listingId: string;
            readonly reviewId: string;
            readonly content: string;
            readonly actor: Actor;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ reply: ListingReviewReply }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'respond',
            input,
            schema: writeReplyInputSchema,
            ctx,
            execute: async (validated, actor) => {
                const { listing } = await this.requireAnswerableReview({
                    listingId: validated.listingId,
                    reviewId: validated.reviewId,
                    actor,
                    ctx
                });
                await this.assertNoLiveReply({ reviewId: validated.reviewId, ctx });
                const filtered = await resolveListingReplyModerationState(validated.content);
                // An admin decision must survive delete-and-repost: a review whose
                // deleted reply an admin moderated gets its new reply held for a human.
                const moderationState = (await this.model.hasAdminModeratedDeletedReply(
                    { reviewId: validated.reviewId },
                    ctx?.tx
                ))
                    ? ModerationStatusEnum.PENDING
                    : filtered;
                try {
                    const reply = await this.model.create(
                        {
                            reviewId: validated.reviewId,
                            authorUserId: actor.id,
                            content: validated.content,
                            moderationState,
                            createdById: actor.id,
                            updatedById: actor.id
                            // TYPE-WORKAROUND: the create payload omits columns the database defaults (timestamps, moderation audit), which the entity type requires.
                        } as unknown as Partial<ListingReviewReply>,
                        ctx?.tx
                    );
                    this.scheduleRevalidation(listing);
                    return { reply };
                } catch (error) {
                    // The unique index is the real guarantee; this turns the race
                    // loser's violation into the same 409 the guard above gives.
                    if (isUniqueViolation(error)) {
                        throw new ServiceError(
                            ServiceErrorCode.ALREADY_EXISTS,
                            'This review already has a reply'
                        );
                    }
                    throw error;
                }
            }
        });
    }

    /**
     * Side-effect-free dry run of {@link respond}: what the assistant's
     * `reply_review` preview needs before a confirmation token is issued. Same
     * answerability check as `respond` (same uniform NOT_FOUND) and ALREADY_EXISTS
     * when the review already has a live reply. Nothing is written.
     *
     * @param input.listingId - The listing the review is on.
     * @param input.reviewId - The review that would be answered.
     * @param input.actor - The listing owner.
     */
    public async prepareReply(
        input: {
            readonly listingId: string;
            readonly reviewId: string;
            readonly actor: Actor;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PreparedListingReviewReply>> {
        return this.runWithLoggingAndValidation({
            methodName: 'prepareReply',
            input,
            schema: reviewIdInputSchema,
            ctx,
            execute: async (validated, actor) => {
                const { review, listing } = await this.requireAnswerableReview({
                    listingId: validated.listingId,
                    reviewId: validated.reviewId,
                    actor,
                    ctx
                });
                await this.assertNoLiveReply({ reviewId: validated.reviewId, ctx });
                return {
                    listingName: listing.name,
                    review: {
                        id: review.id,
                        reviewerId: review.userId,
                        title: review.title,
                        content: review.content,
                        averageRating: review.averageRating,
                        createdAt: review.createdAt
                    }
                };
            }
        });
    }

    /**
     * Rewrites the actor's live reply. The new text passes the content filter
     * again and the reply is marked as edited. An admin decision survives the
     * edit: a REJECTED reply stays REJECTED, and a reply held for a human because
     * an admin moderated a previously deleted one stays PENDING.
     *
     * @param input.reviewId - The review whose reply is edited.
     * @param input.content - The new text.
     * @param input.actor - The listing owner.
     */
    public async editReply(
        input: {
            readonly listingId: string;
            readonly reviewId: string;
            readonly content: string;
            readonly actor: Actor;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ reply: ListingReviewReply }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'editReply',
            input,
            schema: writeReplyInputSchema,
            ctx,
            execute: async (validated, actor) => {
                const { listing } = await this.requireAnswerableReview({
                    listingId: validated.listingId,
                    reviewId: validated.reviewId,
                    actor,
                    ctx
                });
                const live = await this.requireLiveReply({ reviewId: validated.reviewId, ctx });
                const filtered = await resolveListingReplyModerationState(validated.content);
                const adminRejected = live.moderationState === ModerationStatusEnum.REJECTED;
                const heldForHuman =
                    !adminRejected &&
                    (await this.model.hasAdminModeratedDeletedReply(
                        { reviewId: validated.reviewId },
                        ctx?.tx
                    ));
                let moderationState = filtered;
                if (adminRejected) moderationState = ModerationStatusEnum.REJECTED;
                else if (heldForHuman) moderationState = ModerationStatusEnum.PENDING;
                const updated = await this.model.update(
                    { id: live.id },
                    {
                        content: validated.content,
                        moderationState,
                        // A fresh filter verdict is not a human decision: clear the audit
                        // of the previous one unless an admin's rejection is being kept.
                        ...(adminRejected
                            ? {}
                            : { moderatedById: null, moderatedAt: null, moderationReason: null }),
                        editedAt: new Date(),
                        updatedById: actor.id
                        // TYPE-WORKAROUND: the patch clears nullable moderation audit columns the entity type marks optional.
                    } as unknown as Partial<ListingReviewReply>,
                    ctx?.tx
                );
                if (!updated) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, REVIEW_NOT_FOUND_MESSAGE);
                }
                this.scheduleRevalidation(listing);
                return { reply: updated };
            }
        });
    }

    /**
     * Soft-deletes the actor's live reply. The slot frees, so the owner can answer again.
     *
     * @param input.reviewId - The review whose reply is deleted.
     * @param input.actor - The listing owner.
     */
    public async deleteReply(
        input: {
            readonly listingId: string;
            readonly reviewId: string;
            readonly actor: Actor;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ deleted: true }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'deleteReply',
            input,
            schema: reviewIdInputSchema,
            ctx,
            execute: async (validated, actor) => {
                const { listing } = await this.requireAnswerableReview({
                    listingId: validated.listingId,
                    reviewId: validated.reviewId,
                    actor,
                    ctx
                });
                const live = await this.requireLiveReply({ reviewId: validated.reviewId, ctx });
                await this.model.softDelete({ id: live.id }, actor.id, ctx?.tx);
                this.scheduleRevalidation(listing);
                return { deleted: true as const };
            }
        });
    }

    /**
     * Reviews received on ONE of the actor's own listings, each with its live
     * reply (any moderation state: this is the author's view). A listing that is
     * missing, deleted or somebody else's answers NOT_FOUND.
     *
     * @param input.listingId - The actor's listing.
     * @param input.actor - The listing owner.
     * @param input.page - 1-based page.
     * @param input.pageSize - Page size.
     * @param input.unanswered - Keep only reviews with no live reply.
     */
    public async listReceived(
        input: {
            readonly listingId: string;
            readonly actor: Actor;
            readonly page?: number;
            readonly pageSize?: number;
            readonly unanswered?: boolean;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ items: ListingReceivedReviewRow[]; total: number }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'listReceived',
            input,
            schema: receivedInputSchema,
            ctx,
            execute: async (validated, actor) => {
                await this.requireOwnedListing({ listingId: validated.listingId, actor, ctx });
                return this.model.findReceivedByListing(
                    {
                        listingId: validated.listingId,
                        unanswered: validated.unanswered,
                        page: validated.page,
                        pageSize: validated.pageSize
                    },
                    ctx?.tx
                );
            }
        });
    }

    /**
     * The replies the public page may show, keyed by review id. PENDING,
     * REJECTED and deleted replies are never returned.
     *
     * @param input.reviewIds - The reviews on the page being rendered.
     */
    public async getPublicRepliesByReviewIds(input: {
        readonly reviewIds: readonly string[];
    }): Promise<ReadonlyMap<string, { content: string; createdAt: Date; editedAt: Date | null }>> {
        if (input.reviewIds.length === 0) return new Map();
        const rows = await this.model.findPublicByReviewIds({ reviewIds: input.reviewIds });
        return new Map(
            rows.map((row) => [
                row.reviewId,
                { content: row.content, createdAt: row.createdAt, editedAt: row.editedAt }
            ])
        );
    }

    /**
     * Approves or hides a reply (admin). `REJECTED` hides it from the public page.
     *
     * @param input.id - The reply.
     * @param input.decision - `APPROVED` or `REJECTED`.
     * @param input.reason - Why. Cleared when absent.
     * @param input.actor - Must hold the vertical's review-moderate permission.
     */
    public async moderateReply(
        input: {
            readonly id: string;
            readonly decision: ModerationStatusEnum.APPROVED | ModerationStatusEnum.REJECTED;
            readonly reason?: string;
            readonly actor: Actor;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ reply: ListingReviewReply }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'moderateReply',
            input,
            schema: moderateReplyInputSchema,
            ctx,
            execute: async (validated, actor) => {
                this.adapter.checkCanModerate(actor);
                const existing = await this.model.findById(validated.id, ctx?.tx);
                if (!existing || existing.deletedAt) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Reply not found');
                }
                const updated = await this.model.update(
                    { id: validated.id },
                    {
                        moderationState: validated.decision,
                        moderatedById: actor.id,
                        moderatedAt: new Date(),
                        moderationReason: validated.reason ?? null
                        // TYPE-WORKAROUND: the patch writes moderation audit columns the entity type marks optional.
                    } as unknown as Partial<ListingReviewReply>,
                    ctx?.tx
                );
                if (!updated) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Reply not found');
                }
                const review = await this.adapter.findReview({
                    id: existing.reviewId,
                    tx: ctx?.tx
                });
                if (review) {
                    const listing = await this.adapter.findListing({ id: review.listingId });
                    if (listing) this.scheduleRevalidation(listing);
                }
                return { reply: updated };
            }
        });
    }

    /** Loads the actor's own, non-deleted listing, or throws NOT_FOUND. */
    private async requireOwnedListing(args: {
        readonly listingId: string;
        readonly actor: Actor;
        readonly ctx?: ServiceContext;
    }): Promise<ReplyListingRecord> {
        const listing = await this.adapter.findListing({ id: args.listingId, tx: args.ctx?.tx });
        if (!listing || listing.deletedAt || listing.ownerId !== args.actor.id) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, REVIEW_NOT_FOUND_MESSAGE);
        }
        return listing;
    }

    /**
     * Loads the review the actor may answer, or throws NOT_FOUND. A review is
     * answerable when it is publicly visible (APPROVED, ACTIVE, not deleted) and
     * its listing is the actor's and not deleted.
     */
    private async requireAnswerableReview(args: {
        readonly listingId: string;
        readonly reviewId: string;
        readonly actor: Actor;
        readonly ctx?: ServiceContext;
    }): Promise<{ readonly review: ReplyReviewRecord; readonly listing: ReplyListingRecord }> {
        const notFound = () =>
            new ServiceError(ServiceErrorCode.NOT_FOUND, REVIEW_NOT_FOUND_MESSAGE);
        const review = await this.adapter.findReview({ id: args.reviewId, tx: args.ctx?.tx });
        if (
            !review ||
            review.listingId !== args.listingId ||
            review.deletedAt ||
            review.lifecycleState !== LifecycleStatusEnum.ACTIVE ||
            review.moderationState !== ModerationStatusEnum.APPROVED
        ) {
            throw notFound();
        }
        const listing = await this.requireOwnedListing({
            listingId: review.listingId,
            actor: args.actor,
            ctx: args.ctx
        });
        return { review, listing };
    }

    /** Throws ALREADY_EXISTS when the review already carries a live reply. */
    private async assertNoLiveReply(args: {
        readonly reviewId: string;
        readonly ctx?: ServiceContext;
    }): Promise<void> {
        const existing = await this.model.findOne(
            { reviewId: args.reviewId, deletedAt: null },
            args.ctx?.tx
        );
        if (existing) {
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'This review already has a reply'
            );
        }
    }

    private async requireLiveReply(args: {
        readonly reviewId: string;
        readonly ctx?: ServiceContext;
    }): Promise<ListingReviewReply> {
        const live = await this.model.findOne(
            { reviewId: args.reviewId, deletedAt: null },
            args.ctx?.tx
        );
        if (!live) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, REVIEW_NOT_FOUND_MESSAGE);
        }
        return live;
    }

    /** Refreshes the public listing page. Best-effort: never undoes the write. */
    private scheduleRevalidation(listing: ReplyListingRecord): void {
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: this.adapter.vertical,
                slug: listing.slug,
                id: listing.id
            });
        } catch (error) {
            logger.warn(
                { error, listingId: listing.id },
                'Reply revalidation failed (non-blocking)'
            );
        }
    }
}
