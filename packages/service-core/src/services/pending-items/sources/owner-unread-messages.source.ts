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

/** Reads the ids of the accommodations an owner has (soft-deleted excluded). */
export interface OwnedAccommodationIdsPort {
    findIdsByOwnerId(ownerId: string): Promise<string[]>;
}

/**
 * Conversations with activity on the accommodations the actor owns. Same count
 * as `GET /protected/conversations/owner/unread-count`, including its
 * `CONVERSATION_VIEW_OWN` gate. An actor who owns nothing answers 0.
 *
 * @param input.conversations - Port over `ConversationService.getUnreadCount`.
 * @param input.accommodations - Port over `AccommodationModel.findIdsByOwnerId`.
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
            const accommodationIds = await input.accommodations.findIdsByOwnerId(actor.id);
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
