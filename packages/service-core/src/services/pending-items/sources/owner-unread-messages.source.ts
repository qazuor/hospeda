import { PermissionEnum } from '@repo/schemas';
import type { ServiceOutput } from '../../../types';
import type { PendingSource } from '../pending-source';

/** What the owner source needs from the conversation service. */
export interface OwnerUnreadPort {
    getUnreadCount(input: {
        readonly actorId: string;
        readonly actorSide: 'OWNER';
        readonly allVerticals: true;
    }): Promise<ServiceOutput<{ count: number }>>;
}

/**
 * Conversations on any listing the actor owns (accommodation, venue or
 * experience, deleted and purged listings excluded) holding a guest message
 * newer than the owner's last read. Same scope and count as
 * `GET /protected/conversations/owner/unread-count` (HOS-2186), including its
 * `CONVERSATION_VIEW_OWN` gate. An actor who owns nothing answers 0.
 *
 * @param input.conversations - Port over `ConversationService.getUnreadCount`.
 */
export function createOwnerUnreadMessagesSource(input: {
    readonly conversations: OwnerUnreadPort;
}): PendingSource {
    return {
        kind: 'owner_unread_messages',
        href: '/mi-cuenta/consultas-propietario',
        severity: 'warning',
        appliesTo: ({ actor }) => actor.permissions.includes(PermissionEnum.CONVERSATION_VIEW_OWN),
        count: async ({ actor }) => {
            const result = await input.conversations.getUnreadCount({
                actorId: actor.id,
                actorSide: 'OWNER',
                allVerticals: true
            });
            if (result.error) throw new Error(result.error.message);
            return { count: result.data?.count ?? 0 };
        }
    };
}
