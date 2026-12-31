import { afterAll, expect, it } from 'vitest';
import { outgoingMailTimelineModel } from '../../src/models/email-outbox/outgoing-mail-timeline.model.ts';
import { emailOutbox } from '../../src/schemas/email-outbox/email_outbox.dbschema.ts';
import { mailDeliveryEvents } from '../../src/schemas/email-outbox/mail_delivery_event.dbschema.ts';
import { notificationLog } from '../../src/schemas/notification-log/notification_log.dbschema.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';

afterAll(closeTestPool);
const at = (step: number) => new Date(Date.UTC(2026, 10, 1, 0, step));
const sensitive = 'https://example.test/private-mail-link';

it('keeps all attempts and safe steps in order, and matches notices by provider, message and recipient', async () => {
    await withTestTransaction(async (tx) => {
        const id = crypto.randomUUID();
        const recipient = `Owner-${id}@example.test`;
        const firstMessage = `first-${id}`;
        const lastMessage = `last-${id}`;
        await tx.insert(emailOutbox).values({
            id,
            recipientEmail: recipient,
            template: 'welcome_email',
            dedupKey: id,
            payload: { sensitive },
            status: 'sent',
            providerMessageId: lastMessage,
            createdAt: at(0),
            attempts: 3
        });
        await tx.insert(notificationLog).values(
            [
                {
                    step: 1,
                    kind: 'attempt',
                    status: 'failed',
                    error: sensitive,
                    messageId: firstMessage
                },
                {
                    step: 2,
                    kind: 'suppression',
                    status: 'suppressed',
                    error: `suppressed:opt_out ${sensitive}`
                },
                {
                    step: 3,
                    kind: 'escalation',
                    status: 'undeliverable',
                    error: `undeliverable:retries_exhausted ${sensitive}`
                },
                { step: 4, kind: 'attempt', status: 'failed', error: sensitive },
                { step: 5, kind: 'attempt', status: 'sent', messageId: lastMessage }
            ].map(({ step, kind, status, error, messageId }) => ({
                type: 'welcome_email',
                channel: 'email',
                recipient,
                subject: sensitive,
                status,
                createdAt: at(step),
                sentAt: status === 'sent' ? at(step) : null,
                errorMessage: error,
                metadata: { source: 'email_outbox', outboxId: id, kind, messageId }
            }))
        );
        await tx.insert(mailDeliveryEvents).values([
            {
                provider: 'brevo',
                providerMessageId: lastMessage,
                recipient: recipient.toLowerCase(),
                event: 'delivered',
                occurredAt: at(8)
            },
            {
                provider: 'brevo',
                providerMessageId: firstMessage,
                recipient: recipient.toLowerCase(),
                event: 'deferred',
                reasonCode: 'temporary',
                occurredAt: at(6)
            },
            {
                provider: 'brevo',
                providerMessageId: lastMessage,
                recipient: `other-${id}@example.test`,
                event: 'soft_bounce',
                reasonCode: 'mailbox_full',
                occurredAt: at(7)
            },
            {
                provider: 'other',
                providerMessageId: lastMessage,
                recipient: recipient.toLowerCase(),
                event: 'soft_bounce',
                reasonCode: 'mailbox_full',
                occurredAt: at(7)
            }
        ]);

        const timeline = await outgoingMailTimelineModel.findTimeline(
            { source: 'queue', id: `outbox:${id}` },
            tx
        );
        expect(timeline).toEqual([
            { at: at(0), kind: 'created', detail: null },
            { at: at(1), kind: 'attempt', detail: 'unknown' },
            { at: at(2), kind: 'suppressed', detail: 'suppressed:opt_out' },
            { at: at(3), kind: 'escalated', detail: 'undeliverable:retries_exhausted' },
            { at: at(4), kind: 'attempt', detail: 'unknown' },
            { at: at(5), kind: 'attempt', detail: null },
            { at: at(5), kind: 'sent', detail: null },
            { at: at(6), kind: 'notice', detail: 'temporary' },
            { at: at(8), kind: 'notice', detail: null }
        ]);
        expect(JSON.stringify(timeline)).not.toContain(sensitive);
    });
});

it('isolates non-queue sources and returns at most 100 chronological steps', async () => {
    await withTestTransaction(async (tx) => {
        const id = crypto.randomUUID();
        const recipient = `${id}@example.test`;
        await tx.insert(notificationLog).values({
            id,
            type: 'password_reset_requested',
            channel: 'email',
            recipient,
            subject: sensitive,
            status: 'sent',
            metadata: { source: 'app_email', messageId: id },
            createdAt: at(0),
            sentAt: at(1)
        });
        await tx.insert(mailDeliveryEvents).values(
            Array.from({ length: 102 }, (_, step) => ({
                provider: 'brevo',
                providerMessageId: id,
                recipient,
                event: 'deferred' as const,
                reasonCode: 'temporary' as const,
                occurredAt: at(step + 2)
            }))
        );
        expect(
            await outgoingMailTimelineModel.findTimeline({ source: 'notification', id }, tx)
        ).toEqual([]);
        const timeline = await outgoingMailTimelineModel.findTimeline(
            { source: 'app', id: `log:${id}` },
            tx
        );
        expect(timeline).toHaveLength(100);
        expect(timeline.slice(0, 2)).toEqual([
            { at: at(0), kind: 'created', detail: null },
            { at: at(1), kind: 'sent', detail: null }
        ]);
        expect(timeline[99]).toEqual({ at: at(99), kind: 'notice', detail: 'temporary' });
    });
});
