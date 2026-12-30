/**
 * Whether a message can still be written to a conversation (SPEC-085, HOS-1492).
 *
 * @module services/conversation/assert-writable-conversation
 */
import {
    type AccommodationModel,
    type DrizzleClient,
    readConversationListing,
    type SelectConversation
} from '@repo/db';
import {
    ConversationStatusEnum,
    MessageSenderTypeEnum,
    PublicationStatusEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { readListingAccessFacts, resolveResourceStep } from '@repo/verticals';
import { ServiceError } from '../../types/index.js';

/**
 * Refuses a message to a conversation that is not there, whose listing is gone or hidden from the
 * guest, or that is blocked.
 *
 * @param input.conversation - The conversation as it was read
 * @param input.requestedId - The id that was asked for: the only one an answer may name
 * @param input.senderType - Who writes
 * @param input.actorId - The actor of the request
 * @param input.tx - Optional transaction client
 * @param input.accommodationModel - The model that reads the listing
 * @returns The same conversation, known to exist
 * @throws {ServiceError} CONVERSATION_NOT_FOUND, ACCOMMODATION_DELETED or CONVERSATION_BLOCKED
 */
export async function assertWritableConversation({
    conversation,
    requestedId,
    senderType,
    actorId,
    tx,
    accommodationModel
}: {
    readonly conversation: SelectConversation | null | undefined;
    readonly requestedId: string;
    readonly senderType: MessageSenderTypeEnum;
    readonly actorId: string;
    readonly tx: DrizzleClient | undefined;
    readonly accommodationModel: AccommodationModel;
}): Promise<SelectConversation> {
    const notFound = () =>
        new ServiceError(
            ServiceErrorCode.NOT_FOUND,
            `Conversation not found: ${requestedId}`,
            undefined,
            'CONVERSATION_NOT_FOUND'
        );
    if (!conversation) throw notFound();

    // AccommodationModel.findById also returns a soft-deleted row, so `deletedAt` is
    // checked here (loose equality: null and undefined).
    const listing = await readConversationListing(conversation, tx, accommodationModel);
    if (!listing || listing.deletedAt != null) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            `Accommodation has been removed: ${conversation.accommodationId}`,
            undefined,
            'ACCOMMODATION_DELETED'
        );
    }

    // A PURGED listing no longer exists for anybody: its conversation is read-only for the
    // guest AND the owner (HOS-1492, AC:V8a:5, row 28). Checked before the guest-only step
    // so the owner is refused too.
    const facts = readListingAccessFacts({ entity: listing });
    if (facts?.publicationStatus === PublicationStatusEnum.PURGED) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            `Accommodation no longer exists: ${conversation.accommodationId}`,
            undefined,
            'ACCOMMODATION_DELETED'
        );
    }

    if (
        senderType === MessageSenderTypeEnum.GUEST &&
        !resolveResourceStep({
            actorId: actorId,
            facts,
            operation: 'WRITE_ABOUT_LISTING'
        }).allowed
    ) {
        throw notFound();
    }

    if (conversation.status === ConversationStatusEnum.BLOCKED) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'This conversation has been blocked',
            undefined,
            'CONVERSATION_BLOCKED'
        );
    }
    return conversation;
}
