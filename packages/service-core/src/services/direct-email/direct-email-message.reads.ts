/**
 * @module direct-email-message.reads
 *
 * Read side of the direct email message service (HOS-3821).
 */

import type { DirectEmailMessageModel, DirectEmailRecipientModel } from '@repo/db';
import type { DirectEmailMessageDetail } from '@repo/schemas';
import { ServiceErrorCode } from '@repo/schemas';
import type { ServiceContext } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';

/**
 * Reads one message with its recipients.
 *
 * A group send can have thousands of recipients, so they are never read here: the answer has
 * an empty list and `recipientsPaged: true`. The opt-out token is a credential of the
 * recipient's link and is never returned.
 *
 * @param input - Models, message id and transaction
 * @returns The message and its recipients
 * @throws {ServiceError} NOT_FOUND when no message has that id
 */
export async function readDirectEmailDetail(input: {
    readonly messageModel: DirectEmailMessageModel;
    readonly recipientModel: DirectEmailRecipientModel;
    readonly id: string;
    readonly tx: ServiceContext['tx'];
}): Promise<DirectEmailMessageDetail> {
    const message = await input.messageModel.findMessageById(input.id, input.tx);
    if (!message) {
        throw new ServiceError(
            ServiceErrorCode.NOT_FOUND,
            `Direct email not found: ${input.id}`,
            undefined,
            'DIRECT_EMAIL_NOT_FOUND'
        );
    }
    if (message.segmentKey) return { ...message, recipients: [], recipientsPaged: true };
    const recipients = await input.recipientModel.findByMessageId(input.id, input.tx);
    return {
        ...message,
        recipients: recipients.map(({ optOutToken: _omit, ...rest }) => rest)
    };
}
