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
        to: ADMIN_ROUTES.reconciliation.refunds,
        search: {}
    },
    stuckRefunds: {
        labelKey: 'admin-pages.pendingWork.queues.stuckRefunds',
        urgency: 'money',
        to: ADMIN_ROUTES.reconciliation.refunds,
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
