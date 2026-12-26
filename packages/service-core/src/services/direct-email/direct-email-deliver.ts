/**
 * @module direct-email-deliver
 *
 * Delivery orchestration for a validated direct email send.
 */

import type {
    DirectEmailMessageModel,
    DirectEmailRecipientModel,
    DirectEmailSuppressionModel
} from '@repo/db';
import type { SendDirectEmailRequestSchema, SendDirectEmailResponse } from '@repo/schemas';
import type { z } from 'zod';
import type { Actor, ServiceContext, ServiceLogger } from '../../types/index.js';
import type { DirectEmailMailerPort } from './direct-email.ports.js';
import {
    buildDirectEmailFromName,
    findReplay,
    recordRecipient,
    reserveRecipient,
    sendRecipientsInOrder
} from './direct-email-send.helpers.js';

/** Explicit dependencies of the direct email delivery orchestration. */
export interface DirectEmailDeliverDependencies {
    readonly messageModel: DirectEmailMessageModel;
    readonly recipientModel: DirectEmailRecipientModel;
    readonly suppressionModel: DirectEmailSuppressionModel;
    readonly mailer: DirectEmailMailerPort;
    readonly logger: ServiceLogger;
    readonly now: () => number;
    readonly resolveFromEmail: () => string;
    readonly buildOptOutUrl: (token: string) => string;
}

/** Validated input and request context required to deliver a direct email. */
export interface DirectEmailDeliverInput {
    readonly actor: Actor;
    readonly message: z.infer<typeof SendDirectEmailRequestSchema>;
    readonly replyTo: string;
    readonly tx: ServiceContext['tx'];
}

/**
 * Delivers and records a validated direct email batch.
 *
 * @param deps - Models and external capabilities used by delivery
 * @param input - Validated message, actor, sender email and transaction
 * @returns The stored message id and one result per recipient
 */
export async function deliverDirectEmail(
    deps: DirectEmailDeliverDependencies,
    input: DirectEmailDeliverInput
): Promise<SendDirectEmailResponse> {
    const { actor, message, replyTo, tx } = input;
    const replayed = await findReplay({
        messageModel: deps.messageModel,
        recipientModel: deps.recipientModel,
        idempotencyKey: message.idempotencyKey,
        actorId: actor.id,
        tx
    });
    if (replayed) return replayed;

    const fromEmail = deps.resolveFromEmail();
    const fromName = buildDirectEmailFromName(actor.name);
    const suppressed = new Set(
        await deps.suppressionModel.findSuppressedEmails(message.recipients, tx)
    );
    const startedAt = deps.now();
    let createdMessage: { readonly id: string };
    try {
        createdMessage = await deps.messageModel.create(
            {
                subject: message.subject,
                bodyJson: message.bodyJson,
                templateId: message.templateId ?? null,
                sentBy: actor.id,
                fromEmail,
                replyToEmail: replyTo,
                idempotencyKey: message.idempotencyKey
            },
            tx
        );
    } catch (error) {
        // Two requests with the same key raced: the loser replays the winner.
        const raced = await findReplay({
            messageModel: deps.messageModel,
            recipientModel: deps.recipientModel,
            idempotencyKey: message.idempotencyKey,
            actorId: actor.id,
            tx
        });
        if (raced) return raced;
        throw error;
    }

    const results = await sendRecipientsInOrder({
        recipients: message.recipients,
        suppressed,
        mailer: deps.mailer,
        subject: message.subject,
        bodyJson: message.bodyJson,
        fromEmail,
        fromName,
        replyTo,
        optOutUrlFor: deps.buildOptOutUrl,
        now: deps.now,
        startedAt,
        reserve: ({ email, optOutToken }) =>
            reserveRecipient({
                recipientModel: deps.recipientModel,
                logger: deps.logger,
                messageId: createdMessage.id,
                email,
                optOutToken,
                tx
            }),
        record: ({ result, optOutToken, reserved }) =>
            recordRecipient({
                recipientModel: deps.recipientModel,
                logger: deps.logger,
                messageId: createdMessage.id,
                result,
                optOutToken,
                reserved,
                tx
            })
    });
    return { messageId: createdMessage.id, results };
}
