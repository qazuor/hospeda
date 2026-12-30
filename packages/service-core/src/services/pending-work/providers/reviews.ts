import {
    AccommodationReviewReplyModel,
    ExperienceReviewReplyModel,
    VenueReviewReplyModel
} from '@repo/db';
import { ModerationStatusEnum, PermissionEnum } from '@repo/schemas';
import type { Actor, ServiceOutput } from '../../../types/index.js';
import { AccommodationReviewService } from '../../accommodationReview/accommodationReview.service.js';
import { DestinationReviewService } from '../../destinationReview/destinationReview.service.js';
import { ExperienceReviewService } from '../../experience/experience.review.service.js';
import { HostTradeReviewService } from '../../hostTrade/host-trade-review.service.js';
import { HostTradeReviewReplyService } from '../../hostTrade/host-trade-review-reply.service.js';
import { VenueReviewService } from '../../venue/venue.review.service.js';
import type { PendingQueueProvider } from '../queue-provider.js';

const firstPending = { moderationState: ModerationStatusEnum.PENDING, page: 1, pageSize: 1 };
const oldestReview = { ...firstPending, sort: 'createdAt:asc' } as const;
const oldestReply = { ...firstPending, oldestFirst: true } as const;

const destination = new DestinationReviewService({});
const accommodation = new AccommodationReviewService({});
const venue = new VenueReviewService({});
const experience = new ExperienceReviewService({});
const hostTrade = new HostTradeReviewService({});
const hostTradeReply = new HostTradeReviewReplyService({});
const accommodationReply = new AccommodationReviewReplyModel();
const venueReply = new VenueReviewReplyModel();
const experienceReply = new ExperienceReviewReplyModel();

type Page = {
    readonly total: number;
    readonly items: readonly { readonly createdAt: Date }[];
};

function stats(page: Page) {
    return { count: page.total, oldestAt: page.items[0]?.createdAt ?? null };
}

async function readList(result: Promise<ServiceOutput<Page>>) {
    const { data, error } = await result;
    if (!data) throw new Error(error?.message ?? 'Review list did not return data');
    return stats(data);
}

async function readHostTrades({ actor }: { readonly actor: Actor }) {
    const [reviews, replies] = await Promise.all([
        readList(hostTrade.adminList(actor, oldestReview)),
        readList(hostTradeReply.adminList(actor, oldestReview))
    ]);
    const oldestAt =
        reviews.oldestAt && replies.oldestAt
            ? new Date(Math.min(reviews.oldestAt.getTime(), replies.oldestAt.getTime()))
            : (reviews.oldestAt ?? replies.oldestAt);
    return { count: reviews.count + replies.count, oldestAt };
}

/** Reads totals and the first (oldest) row through the linked moderation list queries. */
export const reviewPendingQueues: readonly PendingQueueProvider[] = [
    {
        key: 'destinationReviews',
        requiredPermissions: [
            PermissionEnum.DESTINATION_REVIEW_VIEW,
            PermissionEnum.DESTINATION_REVIEW_MODERATE
        ],
        read: ({ actor }) => readList(destination.adminList(actor, oldestReview))
    },
    {
        key: 'accommodationReviews',
        requiredPermissions: [
            PermissionEnum.ACCOMMODATION_REVIEW_VIEW,
            PermissionEnum.ACCOMMODATION_REVIEW_MODERATE
        ],
        read: ({ actor }) => readList(accommodation.adminList(actor, oldestReview))
    },
    {
        key: 'venueReviews',
        requiredPermissions: [PermissionEnum.VENUE_MODERATE_REVIEW],
        read: ({ actor }) => readList(venue.listForModeration(actor, oldestReview))
    },
    {
        key: 'experienceReviews',
        requiredPermissions: [PermissionEnum.EXPERIENCE_MODERATE_REVIEW],
        read: ({ actor }) => readList(experience.adminList(actor, oldestReview))
    },
    {
        key: 'accommodationReviewReplies',
        requiredPermissions: [PermissionEnum.ACCOMMODATION_REVIEW_MODERATE],
        read: async () => stats(await accommodationReply.findAdminList(oldestReply))
    },
    {
        key: 'venueReviewReplies',
        requiredPermissions: [PermissionEnum.VENUE_MODERATE_REVIEW],
        read: async () => stats(await venueReply.findAdminList(oldestReply))
    },
    {
        key: 'experienceReviewReplies',
        requiredPermissions: [PermissionEnum.EXPERIENCE_MODERATE_REVIEW],
        read: async () => stats(await experienceReply.findAdminList(oldestReply))
    },
    {
        key: 'hostTradeReviews',
        requiredPermissions: [
            PermissionEnum.HOST_TRADE_REVIEW_VIEW_ALL,
            PermissionEnum.HOST_TRADE_REVIEW_MODERATE
        ],
        read: readHostTrades
    }
];
