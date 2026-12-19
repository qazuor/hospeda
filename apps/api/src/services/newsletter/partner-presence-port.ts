import type { PartnerPresencePort } from '@repo/service-core';
import { readPartnerPresenceKeys } from '../partner-presence/partner-presence-read.service';

/** Resolve each distinct owner once against the same effective set used by public pages. */
export function createNewsletterPartnerPresencePort(): PartnerPresencePort {
    return {
        goldOwnerIds: async ({ ownerUserIds }) => {
            const uniqueOwners = [...new Set(ownerUserIds)];
            const presence = await Promise.all(
                uniqueOwners.map(async (userId) => ({
                    userId,
                    keys: await readPartnerPresenceKeys({ userId })
                }))
            );
            return new Set(
                presence.filter(({ keys }) => keys.publicPage).map(({ userId }) => userId)
            );
        }
    };
}
