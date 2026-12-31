import { afterAll, expect, it } from 'vitest';
import { outgoingMailModel } from '../../src/models/email-outbox/outgoing-mail.model.ts';
import { mailDeliveryEvents } from '../../src/schemas/email-outbox/mail_delivery_event.dbschema.ts';
import { notificationLog } from '../../src/schemas/notification-log/notification_log.dbschema.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';

afterAll(closeTestPool);

it('matches the status-filtered list for both inclusive windows', async () => {
    await withTestTransaction(async (tx) => {
        const now = new Date('2040-01-08T12:00:00Z');
        const dayAgo = new Date('2040-01-07T12:00:00Z');
        const weekAgo = new Date('2040-01-01T12:00:00Z');
        const recipient = 'summary@example.test';
        const id = crypto.randomUUID();
        await tx.insert(notificationLog).values(
            [
                { status: 'sent', createdAt: dayAgo, metadata: { messageId: id } },
                { status: 'sent', createdAt: now },
                { status: 'sent', createdAt: new Date(dayAgo.getTime() - 1) },
                { status: 'failed', createdAt: weekAgo },
                { status: 'sent', createdAt: new Date(weekAgo.getTime() - 1) },
                { status: 'sent', createdAt: new Date(now.getTime() + 1) }
            ].map((row) => ({
                ...row,
                type: 'password_reset_requested',
                channel: 'email',
                recipient,
                subject: 'Test'
            }))
        );
        await tx.insert(mailDeliveryEvents).values({
            provider: 'brevo',
            providerMessageId: id,
            recipient,
            event: 'delivered',
            occurredAt: now,
            receivedAt: now
        });
        const summary = await outgoingMailModel.summarize({ now, dayAgo, weekAgo }, tx);
        expect(summary.lastNoticeAt).toEqual(now);
        expect(
            summary.windows.map(({ sent, delivered, failed }) => [sent, delivered, failed])
        ).toEqual([
            [1, 1, 0],
            [2, 1, 1]
        ]);
        for (const window of summary.windows) {
            for (const status of [
                'sent',
                'delivered',
                'bounced',
                'blocked',
                'failed',
                'suppressed'
            ] as const) {
                const list = await outgoingMailModel.list(
                    {
                        status,
                        fromDate: window.period === '24h' ? dayAgo : weekAgo,
                        toDate: now,
                        page: 1,
                        pageSize: 1
                    },
                    tx
                );
                expect(window[status]).toBe(list.total);
            }
        }
    });
});
