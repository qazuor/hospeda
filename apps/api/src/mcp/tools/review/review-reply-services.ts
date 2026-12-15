/**
 * @file review-reply-services.ts
 * @description The reply service of each replyable vertical behind ONE shape
 * (HOS-2707), so `reply_review` calls `prepare` and `respond` without branching
 * on the vertical. Accommodation's service takes `accommodationId` and answers
 * `accommodationName`; venue and experience take `listingId` and answer
 * `listingName`. This adapter is the only place that difference exists.
 *
 * The services are module singletons (tests spy on their prototypes).
 */

import { type ModerationStatusEnum, VerticalEnum } from '@repo/schemas';
import type { Actor, ServiceOutput } from '@repo/service-core';
import {
    AccommodationReviewReplyService,
    ExperienceReviewReplyService,
    VenueReviewReplyService
} from '@repo/service-core';
import { apiLogger } from '../../../utils/logger';
import type { ReviewReplyVertical } from './review-reply-access';

/** The review data the preview frames (same shape for every vertical). */
export interface PreparedReplyReview {
    readonly listingName: string;
    readonly review: {
        readonly id: string;
        readonly reviewerId: string | null;
        readonly title: string | null;
        readonly content: string | null;
        readonly averageRating: number;
        readonly createdAt: Date;
    };
}

/** The reply a successful `respond` returns, as far as the tool reads it. */
export interface WrittenReply {
    readonly id: string;
    readonly moderationState: ModerationStatusEnum;
    readonly createdAt: Date | string;
}

/** What `reply_review` needs from a reply service. */
export interface ReviewReplyPort {
    /** Side-effect-free dry run of `respond`. */
    readonly prepare: (input: {
        readonly listingId: string;
        readonly reviewId: string;
        readonly actor: Actor;
    }) => Promise<ServiceOutput<PreparedReplyReview>>;
    /** Writes the reply. */
    readonly respond: (input: {
        readonly listingId: string;
        readonly reviewId: string;
        readonly content: string;
        readonly actor: Actor;
    }) => Promise<ServiceOutput<{ readonly reply: WrittenReply }>>;
}

const accommodationService = new AccommodationReviewReplyService({ logger: apiLogger });
const venueService = new VenueReviewReplyService({ logger: apiLogger });
const experienceService = new ExperienceReviewReplyService({ logger: apiLogger });

const accommodationPort: ReviewReplyPort = {
    prepare: async ({ listingId, reviewId, actor }) => {
        const prepared = await accommodationService.prepareReply({
            accommodationId: listingId,
            reviewId,
            actor
        });
        if (prepared.error) return { error: prepared.error };
        return {
            data: { listingName: prepared.data.accommodationName, review: prepared.data.review }
        };
    },
    respond: ({ listingId, reviewId, content, actor }) =>
        accommodationService.respond({ accommodationId: listingId, reviewId, content, actor })
};

const venuePort: ReviewReplyPort = {
    prepare: (input) => venueService.prepareReply(input),
    respond: (input) => venueService.respond(input)
};

const experiencePort: ReviewReplyPort = {
    prepare: (input) => experienceService.prepareReply(input),
    respond: (input) => experienceService.respond(input)
};

/**
 * The reply service of a vertical.
 *
 * @param input.vertical - A vertical `REVIEW_REPLY_SUPPORT` marks supported
 * @returns The vertical's `prepare` and `respond`
 */
export function replyServiceFor({ vertical }: { readonly vertical: ReviewReplyVertical }) {
    if (vertical === VerticalEnum.VENUE) return venuePort;
    if (vertical === VerticalEnum.EXPERIENCE) return experiencePort;
    return accommodationPort;
}
