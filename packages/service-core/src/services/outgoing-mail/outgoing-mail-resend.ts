import type { Clock } from '@repo/billing-verticals-contract';
import {
    buildEmailDedupKey,
    buildEventOccurrence,
    type DrizzleClient,
    emailOutboxModel,
    getDb,
    type NotificationLogModel,
    outgoingMailModel
} from '@repo/db';
import { OutgoingMailResendInputSchema } from '@repo/schemas';
import type { Actor } from '../../types/index.js';
import { checkCanSendDirectEmail } from '../direct-email/direct-email.permissions.js';

/** Requeues stored template data without modifying the original or contacting the provider. */
export async function resendOutgoingMail({
    actor,
    id,
    requestId,
    clock,
    bouncedAddressLog,
    db = getDb()
}: {
    readonly actor: Actor;
    readonly id: string;
    readonly requestId: string;
    readonly clock: Clock;
    readonly bouncedAddressLog: Pick<NotificationLogModel, 'hasHardBounce'>;
    readonly db?: DrizzleClient;
}) {
    checkCanSendDirectEmail(actor);
    OutgoingMailResendInputSchema.parse({ requestId });
    return db.transaction(
        async (tx) => {
            const mail = await outgoingMailModel.findById(id, tx);
            if (!mail) return { kind: 'missing' } as const;
            if (mail.source !== 'queue') return { kind: 'not-resendable' } as const;
            const original = await emailOutboxModel.findOne({ id: id.slice('outbox:'.length) }, tx);
            if (!original) return { kind: 'missing' } as const;
            if (await bouncedAddressLog.hasHardBounce({ recipient: original.recipientEmail, tx })) {
                return { kind: 'bounced' } as const;
            }
            if (
                original.recipientUserId &&
                (await emailOutboxModel.getRecipientDeletedAt({
                    recipientUserId: original.recipientUserId,
                    tx
                }))
            ) {
                return { kind: 'closed' } as const;
            }
            if (original.status !== 'failed' && original.status !== 'sent') {
                return { kind: 'queued' } as const;
            }
            const dedupKey = buildEmailDedupKey({
                recipient: original.recipientUserId ?? original.recipientEmail,
                template: original.template,
                occurrence: buildEventOccurrence({ eventId: `resend:${original.id}:${requestId}` })
            });
            const { row } = await emailOutboxModel.enqueue(
                {
                    dedupKey,
                    recipientEmail: original.recipientEmail,
                    recipientUserId: original.recipientUserId,
                    template: original.template,
                    payload: original.payload,
                    channel: original.channel,
                    resentFromId: original.id,
                    sendAfter: clock.now()
                },
                tx
            );
            // A separate READ COMMITTED statement sees the winner after ON CONFLICT waited for it.
            const queued = row ?? (await emailOutboxModel.findByDedupKey({ dedupKey, tx }));
            if (!queued) throw new Error('The deduplicated outgoing mail was not found');
            return {
                kind: 'success',
                id: `outbox:${queued.id}`,
                alreadyQueued: row === null
            } as const;
        },
        { isolationLevel: 'read committed' }
    );
}
