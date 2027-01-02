import { z } from 'zod';

/** Queue keys known to this release, used by the registry and UI catalog. */
export const PendingQueueKeySchema = z.enum([
    'destinationModeration',
    'postModeration',
    'eventModeration',
    'reconciliationMarks',
    'proposedRefunds',
    'stuckRefunds',
    'allianceLeads',
    'whatsappLinkReviews',
    'failedIntegrations',
    'postComments',
    'eventComments',
    'partnerApplications',
    'partnerContent',
    'conversations',
    'failedJobs',
    'outgoingMailFailed',
    'fixRequests',
    'locationDuplicates',
    'accommodationLocationExceptions',
    'venueLocationExceptions',
    'photos',
    'videos',
    'destinationReviews',
    'accommodationReviews',
    'venueReviews',
    'experienceReviews',
    'accommodationReviewReplies',
    'venueReviewReplies',
    'experienceReviewReplies',
    'hostTradeReviews',
    'sentryIssues',
    'calendarErrors'
]);

/** A registered queue key. */
export type PendingQueueKey = z.infer<typeof PendingQueueKeySchema>;

// The wire key remains open so older clients can read the other queues.
const key = z.string().min(1).max(64);
const queue = z.discriminatedUnion('status', [
    z.strictObject({
        key,
        status: z.literal('ok'),
        count: z.number().int().nonnegative(),
        oldestAt: z.iso.datetime().nullable()
    }),
    z.strictObject({ key, status: z.literal('unavailable'), count: z.null(), oldestAt: z.null() })
]);

/** Pending work visible to the requesting operator. */
export const PendingWorkResponseSchema = z.object({
    queues: z.array(queue),
    generatedAt: z.iso.datetime()
});

/** The pending-work wire response. */
export type PendingWorkResponse = z.infer<typeof PendingWorkResponseSchema>;
