import type { TranslationKey } from '@repo/i18n';
import type { PendingQueueKey } from '@repo/schemas';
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
    }
} as const satisfies Record<
    PendingQueueKey,
    {
        readonly labelKey: TranslationKey;
        readonly urgency: 'money' | 'rest';
        readonly to: FileRouteTypes['to'];
        readonly search: Readonly<Record<string, string>>;
    }
>;
