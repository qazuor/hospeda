import type { TranslationKey } from '@repo/i18n';
import { PartnerContentReviewStateEnum, type PendingQueueKey } from '@repo/schemas';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import type { FileRouteTypes } from '@/routeTree.gen';

/** Navigation and display metadata, in tie-break order, for every supported queue. */
export const QUEUE_CATALOG = {
    destinationModeration: {
        labelKey: 'admin-pages.pendingWork.queues.destinationModeration',
        urgency: 'rest',
        to: ADMIN_ROUTES.destinations.list,
        search: { moderationState: 'PENDING' }
    },
    postModeration: {
        labelKey: 'admin-pages.pendingWork.queues.postModeration',
        urgency: 'rest',
        to: ADMIN_ROUTES.posts.list,
        search: { moderationState: 'PENDING' }
    },
    eventModeration: {
        labelKey: 'admin-pages.pendingWork.queues.eventModeration',
        urgency: 'rest',
        to: ADMIN_ROUTES.events.list,
        search: { moderationState: 'PENDING' }
    },
    reconciliationMarks: {
        labelKey: 'admin-pages.pendingWork.queues.reconciliationMarks',
        urgency: 'money',
        to: ADMIN_ROUTES.reconciliation.list,
        search: {}
    },
    proposedRefunds: {
        labelKey: 'admin-pages.pendingWork.queues.proposedRefunds',
        urgency: 'money',
        to: ADMIN_ROUTES.proposedRefunds.list,
        search: {}
    },
    stuckRefunds: {
        labelKey: 'admin-pages.pendingWork.queues.stuckRefunds',
        urgency: 'money',
        to: ADMIN_ROUTES.proposedRefunds.list,
        search: {},
        hash: 'trabadas'
    },
    allianceLeads: {
        labelKey: 'admin-pages.pendingWork.queues.allianceLeads',
        urgency: 'rest',
        to: ADMIN_ROUTES.allianceLeads.list,
        search: { unresolved: true }
    },
    whatsappLinkReviews: {
        labelKey: 'admin-pages.pendingWork.queues.whatsappLinkReviews',
        urgency: 'rest',
        to: ADMIN_ROUTES.whatsappLinkReviews.list,
        search: {}
    },
    failedIntegrations: {
        labelKey: 'admin-pages.pendingWork.queues.failedIntegrations',
        urgency: 'rest',
        to: ADMIN_ROUTES.integrations.list,
        search: { solapa: 'entregas', estado: 'dead' }
    },
    postComments: {
        labelKey: 'admin-pages.pendingWork.queues.postComments',
        urgency: 'rest',
        to: ADMIN_ROUTES.comments.list,
        search: { entityType: 'POST', moderationState: 'PENDING' }
    },
    eventComments: {
        labelKey: 'admin-pages.pendingWork.queues.eventComments',
        urgency: 'rest',
        to: ADMIN_ROUTES.comments.list,
        search: { entityType: 'EVENT', moderationState: 'PENDING' }
    },
    partnerApplications: {
        labelKey: 'admin-pages.pendingWork.queues.partnerApplications',
        urgency: 'rest',
        to: ADMIN_ROUTES.partnerApplications.list,
        search: {}
    },
    partnerContent: {
        labelKey: 'admin-pages.pendingWork.queues.partnerContent',
        urgency: 'rest',
        to: ADMIN_ROUTES.partners.list,
        search: { contentReviewState: PartnerContentReviewStateEnum.PENDING },
        approximateAge: true
    },
    conversations: {
        labelKey: 'admin-pages.pendingWork.queues.conversations',
        urgency: 'money',
        to: ADMIN_ROUTES.conversations.list,
        search: { conversationStatus: 'PENDING_OWNER' }
    },
    failedJobs: {
        labelKey: 'admin-pages.pendingWork.queues.failedJobs',
        urgency: 'rest',
        to: ADMIN_ROUTES.cronJobs.list,
        search: { estado: 'con-fallas' }
    },
    fixRequests: {
        labelKey: 'admin-pages.pendingWork.queues.fixRequests',
        urgency: 'rest',
        to: '/content/fix-requests',
        search: { ownerReported: 'yes' }
    },
    locationDuplicates: {
        labelKey: 'admin-pages.pendingWork.queues.locationDuplicates',
        urgency: 'rest',
        to: '/platform/location-duplicates',
        search: {}
    },
    accommodationLocationExceptions: {
        labelKey: 'admin-pages.pendingWork.queues.accommodationLocationExceptions',
        urgency: 'rest',
        to: '/platform/location-exception-requests',
        search: { vertical: 'accommodations' }
    },
    venueLocationExceptions: {
        labelKey: 'admin-pages.pendingWork.queues.venueLocationExceptions',
        urgency: 'rest',
        to: '/platform/location-exception-requests',
        search: { vertical: 'venues' }
    },
    photos: {
        labelKey: 'admin-pages.pendingWork.queues.photos',
        urgency: 'rest',
        to: '/pendientes/fotos',
        search: {}
    },
    videos: {
        labelKey: 'admin-pages.pendingWork.queues.videos',
        urgency: 'rest',
        to: '/pendientes/videos',
        search: { vertical: 'all' }
    }
} as const satisfies Record<
    PendingQueueKey,
    {
        readonly labelKey: TranslationKey;
        readonly urgency: 'money' | 'rest';
        readonly to: FileRouteTypes['to'];
        readonly search: Readonly<Record<string, string | boolean>>;
        readonly hash?: string;
        readonly approximateAge?: boolean;
    }
>;
