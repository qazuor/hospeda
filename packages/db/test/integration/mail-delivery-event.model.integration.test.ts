/**
 * @file mail-delivery-event.model.integration.test.ts
 * @description HOS-3774 — the delivery notices of outgoing mail and the columns and
 * indexes of the same migration, on a database built by the committed migrations.
 */
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { emailOutboxModel } from '../../src/models/email-outbox/email-outbox.model.ts';
import {
    MailDeliveryEventModel,
    type RecordMailDeliveryEventInput
} from '../../src/models/email-outbox/mail-delivery-event.model.ts';
import { emailOutbox } from '../../src/schemas/email-outbox/email_outbox.dbschema.ts';
import {
    MAIL_DELIVERY_EVENTS,
    MAIL_DELIVERY_REASONS,
    type MailDeliveryEventKind,
    type MailDeliveryReason,
    mailDeliveryEvents
} from '../../src/schemas/email-outbox/mail_delivery_event.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { DbError } from '../../src/utils/error.ts';
import { dbLogger } from '../../src/utils/logger.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';

const model = new MailDeliveryEventModel();

afterAll(async () => closeTestPool());

/** One valid notice; a test overrides only what it is about. */
function notice(
    overrides: Partial<RecordMailDeliveryEventInput> = {}
): RecordMailDeliveryEventInput {
    return {
        provider: 'brevo',
        providerMessageId: '<msg-1@brevo>',
        recipient: 'ana@example.com',
        event: 'deferred',
        occurredAt: new Date('2026-12-20T10:00:00Z'),
        ...overrides
    };
}

/** Inserts a notice received at a given instant. */
async function receivedAt(tx: DrizzleClient, id: string, at: string): Promise<void> {
    await tx.insert(mailDeliveryEvents).values({
        ...notice({ providerMessageId: id }),
        receivedAt: new Date(at)
    });
}

describe('MailDeliveryEventModel.record', () => {
    it('keeps one row when the provider repeats the same notice', async () => {
        await withTestTransaction(async (tx) => {
            const first = await model.record(notice(), tx);
            const again = await model.record(notice({ recipient: ' Ana@Example.com ' }), tx);

            const rows = await tx.select().from(mailDeliveryEvents);
            expect(first).toEqual({ inserted: true });
            expect(again).toEqual({ inserted: false });
            expect(rows).toHaveLength(1);
            expect(rows[0]?.recipient).toBe('ana@example.com');
            expect(rows[0]?.reasonCode).toBeNull();
        });
    });

    it('keeps two notices of the same kind at different instants', async () => {
        await withTestTransaction(async (tx) => {
            await model.record(notice(), tx);
            const later = await model.record(
                notice({ occurredAt: new Date('2026-12-20T11:00:00Z') }),
                tx
            );

            expect(later).toEqual({ inserted: true });
            expect(await tx.select().from(mailDeliveryEvents)).toHaveLength(2);
        });
    });

    it('accepts every declared kind and reason', async () => {
        await withTestTransaction(async (tx) => {
            for (const event of MAIL_DELIVERY_EVENTS) {
                expect(await model.record(notice({ event }), tx)).toEqual({ inserted: true });
            }
            for (const reasonCode of MAIL_DELIVERY_REASONS) {
                const providerMessageId = `<${reasonCode}@brevo>`;
                expect(await model.record(notice({ reasonCode, providerMessageId }), tx)).toEqual({
                    inserted: true
                });
            }
        });
    });

    it.each([
        ['kind', notice({ event: 'opened' as MailDeliveryEventKind })],
        ['reason', notice({ reasonCode: '550 no such user' as MailDeliveryReason })]
    ])('rejects an unknown %s without logging the address', async (_label, input) => {
        const logged = vi.spyOn(dbLogger, 'error').mockImplementation(() => undefined);
        try {
            await withTestTransaction(async (tx) => {
                const failure = await tx
                    .transaction((nested) => model.record(input, nested as DrizzleClient))
                    .catch((error: unknown) => error);

                expect(failure).toBeInstanceOf(DbError);
                expect((failure as DbError).message).toContain('SQLSTATE 23514');
                expect(logged).toHaveBeenCalledTimes(1);
                expect(JSON.stringify(logged.mock.calls)).not.toContain(input.recipient);
                expect(String((failure as DbError).cause)).not.toContain(input.recipient);
                expect(await tx.select().from(mailDeliveryEvents)).toHaveLength(0);
            });
        } finally {
            logged.mockRestore();
        }
    });
});

describe('MailDeliveryEventModel reads', () => {
    it('returns the notices of the given messages, oldest first', async () => {
        await withTestTransaction(async (tx) => {
            const at = (hour: string) => new Date(`2026-12-20T${hour}:00:00Z`);
            await model.record(notice({ event: 'delivered', occurredAt: at('12') }), tx);
            await model.record(notice({ occurredAt: at('10') }), tx);
            await model.record(notice({ providerMessageId: '<other@brevo>' }), tx);

            const found = await model.findByMessageIds({ ids: ['<msg-1@brevo>'] }, tx);

            expect(found.map((row) => row.event)).toEqual(['deferred', 'delivered']);
            expect(await model.findByMessageIds({ ids: [] }, tx)).toEqual([]);
        });
    });

    it('answers when the last notice arrived, or null', async () => {
        await withTestTransaction(async (tx) => {
            expect(await model.lastReceivedAt(tx)).toBeNull();
            await receivedAt(tx, 'new', '2026-12-20T10:00:00Z');
            await receivedAt(tx, 'old', '2026-12-01T10:00:00Z');

            expect(await model.lastReceivedAt(tx)).toEqual(new Date('2026-12-20T10:00:00Z'));
        });
    });
});

describe('MailDeliveryEventModel.purgeOlderThan', () => {
    it('deletes only older notices, at most `limit` per call', async () => {
        await withTestTransaction(async (tx) => {
            const before = new Date('2026-06-01T00:00:00Z');
            for (const id of ['a', 'b', 'c']) await receivedAt(tx, id, '2026-05-01T00:00:00Z');
            await receivedAt(tx, 'edge', before.toISOString());

            expect(await model.purgeOlderThan({ before, limit: 2 }, tx)).toBe(2);
            expect(await model.purgeOlderThan({ before, limit: 2 }, tx)).toBe(1);
            expect(await model.purgeOlderThan({ before, limit: 2 }, tx)).toBe(0);
            const left = await tx.select().from(mailDeliveryEvents);
            expect(left.map((row) => row.providerMessageId)).toEqual(['edge']);
        });
    });
});

describe('the rest of the migration', () => {
    it('marks a resend and clears the mark when the original row goes', async () => {
        await withTestTransaction(async (tx) => {
            const mail = (dedupKey: string) => ({
                recipientEmail: 'ana@example.com',
                template: 'welcome',
                dedupKey
            });
            const original = await emailOutboxModel.enqueue(mail('original'), tx);
            const originalId = original.row?.id as string;
            expect(original.row?.resentFromId).toBeNull();
            const [resend] = await tx
                .insert(emailOutbox)
                .values({ ...mail('resend'), resentFromId: originalId })
                .returning();
            expect(resend?.resentFromId).toBe(originalId);

            await tx.delete(emailOutbox).where(eq(emailOutbox.id, originalId));

            const [after] = await tx.select().from(emailOutbox);
            expect(after?.resentFromId).toBeNull();
        });
    });

    it.each([
        [
            'email_outbox_recipient_email_lower_idx',
            "SELECT 1 FROM email_outbox WHERE lower(recipient_email) = 'a'"
        ],
        [
            'email_outbox_provider_message_id_idx',
            "SELECT 1 FROM email_outbox WHERE provider_message_id = 'a'"
        ],
        [
            'notificationLog_recipientLower_idx',
            "SELECT 1 FROM notification_log WHERE lower(recipient) = 'a'"
        ],
        [
            'notificationLog_messageId_idx',
            "SELECT 1 FROM notification_log WHERE metadata->>'messageId' = 'a'"
        ],
        [
            'notificationLog_outboxId_idx',
            "SELECT 1 FROM notification_log WHERE metadata->>'outboxId' = 'a'"
        ],
        [
            'mail_delivery_event_message_idx',
            "SELECT 1 FROM mail_delivery_event WHERE provider_message_id = 'a'"
        ]
    ])('serves its search with %s', async (indexName, query) => {
        await withTestTransaction(async (tx) => {
            await tx.execute(sql`SET LOCAL enable_seqscan = off`);
            const plan = await tx.execute(sql.raw(`EXPLAIN ${query}`));
            expect(JSON.stringify(plan.rows)).toContain(indexName);
        });
    });
});
