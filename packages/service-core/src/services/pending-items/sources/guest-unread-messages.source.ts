import type { ServiceOutput } from '../../../types';
import type { PendingSource } from '../pending-source';

/** What the guest source needs from the conversation service. */
export interface GuestUnreadPort {
    getUnreadCount(input: {
        readonly actorId: string;
        readonly actorSide: 'GUEST';
    }): Promise<ServiceOutput<{ count: number }>>;
}

/**
 * Conversations the actor started as a guest whose owner replied after the
 * actor's last read (or the actor never read them). Same count as
 * `GET /protected/conversations/unread-count`. Applies to every signed-in actor.
 *
 * @param input.conversations - Port over `ConversationService.getUnreadCount`.
 */
export function createGuestUnreadMessagesSource(input: {
    readonly conversations: GuestUnreadPort;
}): PendingSource {
    return {
        kind: 'guest_unread_messages',
        href: '/mi-cuenta/consultas',
        severity: 'info',
        appliesTo: ({ actor }) => Boolean(actor.id),
        count: async ({ actor }) => {
            const result = await input.conversations.getUnreadCount({
                actorId: actor.id,
                actorSide: 'GUEST'
            });
            if (result.error) throw new Error(result.error.message);
            return { count: result.data?.count ?? 0 };
        }
    };
}
