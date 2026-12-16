import type { ReputationTarget } from '@repo/schemas';
import { PermissionEnum } from '@repo/schemas';

/** Configuration for reputation routes outside the legacy accommodation surface. */
export const googleReputationRoutes = {
    venue: {
        vertical: 'venue',
        own: PermissionEnum.VENUE_EDIT_OWN,
        editAll: PermissionEnum.VENUE_EDIT_ALL,
        viewAll: PermissionEnum.VENUE_VIEW_ALL
    },
    experience: {
        vertical: 'experience',
        own: PermissionEnum.EXPERIENCE_EDIT_OWN,
        editAll: PermissionEnum.EXPERIENCE_EDIT_ALL,
        viewAll: PermissionEnum.EXPERIENCE_VIEW_ALL
    }
} as const;

/** Route configuration for either Google-only vertical. */
export type GoogleReputationRoute =
    (typeof googleReputationRoutes)[keyof typeof googleReputationRoutes];

/** Preserve the legacy service signature for accommodation callers. */
export function routeTarget(
    listingId: string,
    config?: GoogleReputationRoute
): string | ReputationTarget {
    return config ? { vertical: config.vertical, listingId } : listingId;
}
