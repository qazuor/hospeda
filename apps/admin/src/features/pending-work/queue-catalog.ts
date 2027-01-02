import type { TranslationKey } from '@repo/i18n';
import {
    CalendarSyncStatusEnum,
    PartnerContentReviewStateEnum,
    type PendingQueueKey
} from '@repo/schemas';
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
    outgoingMailFailed: {
        labelKey: 'admin-pages.pendingWork.queues.outgoingMailFailed',
        urgency: 'rest',
        to: ADMIN_ROUTES.outgoingMail.list,
        search: {},
        windowedSearch: (generatedAt: string) => ({ pendingAsOf: generatedAt })
    },
    fixRequests: {
        labelKey: 'admin-pages.pendingWork.queues.fixRequests',
        urgency: 'rest',
        to: ADMIN_ROUTES.fixRequests.list,
        search: { ownerReported: 'yes' }
    },
    locationDuplicates: {
        labelKey: 'admin-pages.pendingWork.queues.locationDuplicates',
        urgency: 'rest',
        to: ADMIN_ROUTES.locationDuplicates.list,
        search: {}
    },
    accommodationLocationExceptions: {
        labelKey: 'admin-pages.pendingWork.queues.accommodationLocationExceptions',
        urgency: 'rest',
        to: ADMIN_ROUTES.locationExceptionRequests.list,
        search: { vertical: 'accommodations' }
    },
    venueLocationExceptions: {
        labelKey: 'admin-pages.pendingWork.queues.venueLocationExceptions',
        urgency: 'rest',
        to: ADMIN_ROUTES.locationExceptionRequests.list,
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
    },
    destinationReviews: {
        labelKey: 'admin-pages.pendingWork.queues.destinationReviews',
        urgency: 'rest',
        to: '/pendientes/resenas',
        search: { tipo: 'destinos' }
    },
    accommodationReviews: {
        labelKey: 'admin-pages.pendingWork.queues.accommodationReviews',
        urgency: 'rest',
        to: '/pendientes/resenas',
        search: { tipo: 'alojamientos' }
    },
    venueReviews: {
        labelKey: 'admin-pages.pendingWork.queues.venueReviews',
        urgency: 'rest',
        to: '/pendientes/resenas',
        search: { tipo: 'locales' }
    },
    experienceReviews: {
        labelKey: 'admin-pages.pendingWork.queues.experienceReviews',
        urgency: 'rest',
        to: '/pendientes/resenas',
        search: { tipo: 'experiencias' }
    },
    accommodationReviewReplies: {
        labelKey: 'admin-pages.pendingWork.queues.accommodationReviewReplies',
        urgency: 'rest',
        to: '/pendientes/resenas',
        search: { tipo: 'alojamientos', vista: 'respuestas' }
    },
    venueReviewReplies: {
        labelKey: 'admin-pages.pendingWork.queues.venueReviewReplies',
        urgency: 'rest',
        to: '/pendientes/resenas',
        search: { tipo: 'locales', vista: 'respuestas' }
    },
    experienceReviewReplies: {
        labelKey: 'admin-pages.pendingWork.queues.experienceReviewReplies',
        urgency: 'rest',
        to: '/pendientes/resenas',
        search: { tipo: 'experiencias', vista: 'respuestas' }
    },
    sentryIssues: {
        labelKey: 'admin-pages.pendingWork.queues.sentryIssues',
        urgency: 'rest',
        to: ADMIN_ROUTES.sentryIssues.list,
        search: {},
        ageLabel: 'admin-pages.pendingWork.lastSeen'
    },
    calendarErrors: {
        labelKey: 'admin-pages.pendingWork.queues.calendarErrors',
        urgency: 'rest',
        to: ADMIN_ROUTES.calendarConnections.list,
        search: { status: CalendarSyncStatusEnum.ERROR, isActive: true },
        ageLabel: 'admin-pages.pendingWork.lastRun'
    },
    hostTradeReviews: {
        labelKey: 'admin-pages.pendingWork.queues.hostTradeReviews',
        urgency: 'rest',
        to: '/clientes/oficios/moderacion',
        search: { estado: 'PENDING' }
    }
} as const satisfies Record<
    PendingQueueKey,
    {
        readonly labelKey: TranslationKey;
        readonly urgency: 'money' | 'rest';
        readonly to: FileRouteTypes['to'];
        readonly search: Readonly<Record<string, string | boolean>>;
        readonly windowedSearch?: (generatedAt: string) => Readonly<Record<string, string>>;
        readonly hash?: string;
        readonly approximateAge?: boolean;
        readonly ageLabel?: TranslationKey;
    }
>;
