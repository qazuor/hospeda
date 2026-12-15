/**
 * @file listingReviewReply.adapter.ts
 * @description What differs between the venue and the experience review reply
 * service (HOS-2707): the review and listing records they read, the models and the
 * moderate permission. Split from `listingReviewReply.service.ts` to keep it under
 * the file size limit.
 */

import type {
    ExperienceModel,
    ExperienceReviewModel,
    ExperienceReviewReplyModel,
    VenueModel,
    VenueReviewModel,
    VenueReviewReplyModel
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { getRevalidationService } from '../../revalidation/revalidation-init.js';
import type { Actor, ServiceContext } from '../../types';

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
 * Refreshes the public listing page after a reply write. Best-effort: a failure is
 * logged and never undoes the write.
 *
 * @param input.vertical - `venue` or `experience`
 * @param input.listing - The listing whose page shows the reply
 */
export function scheduleListingRevalidation(input: {
    readonly vertical: ListingReplyVertical;
    readonly listing: ReplyListingRecord;
}): void {
    try {
        getRevalidationService()?.scheduleRevalidation({
            entityType: input.vertical,
            slug: input.listing.slug,
            id: input.listing.id
        });
    } catch (error) {
        logger.warn(
            { error, listingId: input.listing.id },
            'Reply revalidation failed (non-blocking)'
        );
    }
}
