/**
 * What a write to a conversation takes first, so a merge of listings (HOS-55) neither loses it nor
 * makes it reach more than it was meant to. Every function runs inside the caller's transaction.
 *
 * @module services/conversation/lock-live-conversation
 */
import type { ConversationModel, DrizzleClient, SelectConversation } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types/index.js';

/** The answer for a listing that is not there. The routes tell it apart by its reason. */
export const listingGoneError = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.NOT_FOUND,
        'Listing not found',
        undefined,
        'ACCOMMODATION_DELETED'
    );

/** The answer for a conversation that is not there. */
export const conversationGoneError = (id: string): ServiceError =>
    new ServiceError(
        ServiceErrorCode.NOT_FOUND,
        `Conversation not found: ${id}`,
        undefined,
        'CONVERSATION_NOT_FOUND'
    );

/**
 * Waits for a merge that has the listing, and refuses when the merge retired it. Only an
 * accommodation is merged: for any other listing this does nothing.
 *
 * @param input.model - The conversations
 * @param input.ref - The listing the inquiry is about
 * @param input.tx - The transaction that inserts the inquiry
 * @throws {ServiceError} NOT_FOUND, the same as for a listing that was not there to begin with
 */
export async function lockLiveListing({
    model,
    ref,
    tx
}: {
    readonly model: Pick<ConversationModel, 'lockListing'>;
    readonly ref: { readonly vertical: string; readonly id: string };
    readonly tx: DrizzleClient;
}): Promise<void> {
    if (ref.vertical !== 'accommodation') return;
    if ((await model.lockListing(ref.id, tx)).isDeleted) throw listingGoneError();
}

/**
 * Takes the conversation that has the messages: the named one, or the one a merge joined it to.
 * Permissions and states are checked on the row this returns.
 *
 * @param input.model - The conversations
 * @param input.id - The conversation the caller named
 * @param input.tx - The transaction that writes
 * @throws {ServiceError} NOT_FOUND when it was deleted and nothing took its place
 */
export async function lockLiveConversation({
    model,
    id,
    tx
}: {
    readonly model: Pick<ConversationModel, 'lockCurrent'>;
    readonly id: string;
    readonly tx: DrizzleClient;
}): Promise<SelectConversation> {
    const row = await model.lockCurrent(id, tx);
    if (!row) throw conversationGoneError(id);
    return row;
}
