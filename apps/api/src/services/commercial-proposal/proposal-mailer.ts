/**
 * The mailer of the commercial proposal service (HOS-3319, spec section 13.1):
 * it wires the port to the idempotency lookup and to the direct email service,
 * which own the email tables.
 *
 * @module services/commercial-proposal/proposal-mailer
 */

import { DirectEmailMessageModel, DirectEmailRecipientModel } from '@repo/db';
import {
    type DirectEmailMessageService,
    findProposalSendReplay,
    type ProposalMailerPort
} from '@repo/service-core';

/**
 * Creates the production proposal mailer.
 *
 * @param deps.getMessageService - The process-wide direct email service, read on each send
 * @returns The port the proposal service takes
 */
export function createProposalMailer({
    getMessageService
}: {
    readonly getMessageService: () => Pick<DirectEmailMessageService, 'sendWithAttachment'>;
}): ProposalMailerPort {
    const messageModel = new DirectEmailMessageModel();
    const recipientModel = new DirectEmailRecipientModel();

    return {
        findReplay: (input) =>
            findProposalSendReplay({ ...input, messageModel, recipientModel, tx: undefined }),

        async send({ actor, versionId, ...email }) {
            const result = await getMessageService().sendWithAttachment(actor, {
                ...email,
                commercialProposalVersionId: versionId
            });
            if (result.error) throw result.error;
            return result.data;
        }
    };
}
