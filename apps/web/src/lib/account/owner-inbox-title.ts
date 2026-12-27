/**
 * @file owner-inbox-title.ts
 * @description The name of the owner inbox for one viewer. One page serves the three
 * verticals; its name follows the same order as the side menu (host, venue, experience).
 */

import { canAccessPublisherArea } from '@/lib/account/publisher-access';

/**
 * i18n key of the owner inbox title.
 *
 * @param params.permissions - The viewer's effective permissions.
 * @returns «huéspedes» for a host, else the venue or experience wording.
 */
export function ownerInboxTitleKey({
    permissions
}: {
    readonly permissions: readonly string[];
}): string {
    if (!canAccessPublisherArea({ area: 'host', permissions })) {
        for (const area of ['venue', 'experience'] as const) {
            if (canAccessPublisherArea({ area, permissions })) {
                return `listing.owner.messages.title.${area}`;
            }
        }
    }
    return 'conversations.inbox.ownerInboxTitle';
}
