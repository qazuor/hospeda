/**
 * Delivers the message of an inquiry that was just verified to the one its email already had in the
 * same listing (HOS-55, U13.10). Only a merge of listings leaves both in one.
 *
 * @module services/conversation/deliver-to-verified-conversation
 */
import { conversations, type DrizzleClient, eq, messages, type SelectConversation } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types/index.js';
import { joinRequestedUnits } from './requested-units.js';

/**
 * Adds the held message to the verified conversation, with what it asked for.
 *
 * @param input.tx - The transaction, with both conversations locked
 * @param input.sibling - The verified conversation, as read under its lock
 * @param input.held - The inquiry whose link was opened
 * @throws {ServiceError} CONVERSATION_BLOCKED when the owner had blocked the verified one
 */
export async function deliverToVerifiedConversation({
    tx,
    sibling,
    held
}: {
    readonly tx: DrizzleClient;
    readonly sibling: SelectConversation;
    readonly held: SelectConversation;
}): Promise<void> {
    // After the locks: whoever answered while this waited goes before.
    const now = new Date();
    if (sibling.status === 'BLOCKED') {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'This conversation has been blocked',
            undefined,
            'CONVERSATION_BLOCKED'
        );
    }
    if (held.pendingMessage) {
        await tx.insert(messages).values({
            conversationId: sibling.id,
            senderType: 'GUEST' as const,
            userId: null,
            body: held.pendingMessage,
            status: 'VISIBLE' as const,
            createdAt: now
        });
    }
    const isUnbooked = !sibling.checkIn && !sibling.checkOut && !sibling.guests;
    await tx
        .update(conversations)
        .set({
            requestedUnits: joinRequestedUnits({
                lists: [sibling.requestedUnits, held.requestedUnits]
            }),
            ...(isUnbooked && {
                checkIn: held.checkIn,
                checkOut: held.checkOut,
                guests: held.guests
            }),
            ...(held.pendingMessage && {
                status: 'PENDING_OWNER' as const,
                lastActivityAt: now,
                lastGuestMessageAt: now,
                firstGuestMessageAt: sibling.firstGuestMessageAt ?? now,
                guestMessageCount: sibling.guestMessageCount + 1
            })
        })
        .where(eq(conversations.id, sibling.id));
}
