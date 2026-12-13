import { PermissionEnum } from '@repo/schemas';
import type { ServiceOutput } from '../../../types';
import type { PendingSource } from '../pending-source';

/** What the owner source needs from the conversation service. */
export interface OwnerUnreadPort {
    getUnreadCount(input: {
        readonly actorId: string;
        readonly actorSide: 'OWNER';
        readonly accommodationIds: string[];
    }): Promise<ServiceOutput<{ count: number }>>;
}

/**
 * Reads the ids of the accommodations in an owner's conversation inbox: every
 * accommodation with that `ownerId`, soft-deleted ones INCLUDED, exactly what
 * the inbox and `GET /protected/conversations/owner/unread-count` scope by. Do
 * not back it with `AccommodationModel.findIdsByOwnerId`, which excludes
 * soft-deleted rows and would make the badge undercount the inbox.
 */
export interface OwnedAccommodationIdsPort {
    findInboxAccommodationIds(ownerId: string): Promise<string[]>;
}

/**
 * Conversations on the accommodations the actor owns holding a guest message
 * newer than the owner's last read. Same count
 * as `GET /protected/conversations/owner/unread-count`, including its
 * `CONVERSATION_VIEW_OWN` gate. An actor who owns nothing answers 0.
 *
 * @param input.conversations - Port over `ConversationService.getUnreadCount`.
 * @param input.accommodations - Port over the inbox's accommodation scope (soft-deleted included).
 */
export function createOwnerUnreadMessagesSource(input: {
    readonly conversations: OwnerUnreadPort;
    readonly accommodations: OwnedAccommodationIdsPort;
}): PendingSource {
    return {
        kind: 'owner_unread_messages',
        href: '/mi-cuenta/consultas-propietario',
        severity: 'warning',
        appliesTo: ({ actor }) => actor.permissions.includes(PermissionEnum.CONVERSATION_VIEW_OWN),
        count: async ({ actor }) => {
            const accommodationIds = await input.accommodations.findInboxAccommodationIds(actor.id);
            if (accommodationIds.length === 0) return { count: 0 };
            const result = await input.conversations.getUnreadCount({
                actorId: actor.id,
                actorSide: 'OWNER',
                accommodationIds
            });
            if (result.error) throw new Error(result.error.message);
            return { count: result.data?.count ?? 0 };
        }
    };
}
