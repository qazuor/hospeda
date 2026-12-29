/**
 * Integration tests for the outgoing-mail list (HOS-3771, AC-F7b-1.1/1.2/1.3/1.4).
 *
 * Real rows are committed and deleted in `afterEach`, mirroring
 * `email-outbox.model.integration.test.ts`.
 */
import { inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { outgoingMailModel } from '../../src/models/email-outbox/outgoing-mail.model.ts';
import { emailOutbox } from '../../src/schemas/email-outbox/email_outbox.dbschema.ts';
import { mailDeliveryEvents } from '../../src/schemas/email-outbox/mail_delivery_event.dbschema.ts';
import { notificationLog } from '../../src/schemas/notification-log/notification_log.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { closeTestPool, getTestDb } from './helpers.ts';

const outboxIds: string[] = [];
const logIds: string[] = [];
const noticeIds: string[] = [];
const userIds: string[] = [];

beforeAll(() => {
    setDb(getTestDb());
});

afterEach(async () => {
    const db = getTestDb();
    if (noticeIds.length > 0) {
        await db.delete(mailDeliveryEvents).where(inArray(mailDeliveryEvents.id, noticeIds));
        noticeIds.length = 0;
    }
    if (logIds.length > 0) {
        await db.delete(notificationLog).where(inArray(notificationLog.id, logIds));
        logIds.length = 0;
    }
    if (outboxIds.length > 0) {
        await db.delete(emailOutbox).where(inArray(emailOutbox.id, outboxIds));
        outboxIds.length = 0;
    }
    if (userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, userIds));
        userIds.length = 0;
    }
});

afterAll(async () => {
    await closeTestPool();
});

/** Seeds one account, tracked for cleanup. */
async function seedUser(): Promise<string> {
    const db = getTestDb();
    const [user] = await db
        .insert(users)
        .values({
            email: `outgoing-${crypto.randomUUID()}@example.test`,
            displayName: 'Outgoing mail test user',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    if (!user) throw new Error('user missing');
    userIds.push(user.id);
    return user.id;
}

/** Seeds one outbox row, tracked for cleanup. */
async function seedOutbox(input: {
    readonly recipient: string;
    readonly status?: 'pending' | 'processing' | 'sent' | 'failed' | 'retry';
    readonly attempts?: number;
    readonly providerMessageId?: string | null;
    readonly lastError?: string | null;
    readonly template?: string;
    readonly recipientUserId?: string | null;
    readonly resentFromId?: string | null;
}): Promise<string> {
    const db = getTestDb();
    const [row] = await db
        .insert(emailOutbox)
        .values({
            recipientUserId: input.recipientUserId ?? null,
            recipientEmail: input.recipient,
            template: input.template ?? 'welcome_email',
            payload: { secret: 'never-in-the-list' },
            status: input.status ?? 'pending',
            dedupKey: `out:${crypto.randomUUID()}`,
            attempts: input.attempts ?? 0,
            providerMessageId: input.providerMessageId ?? null,
            lastError: input.lastError ?? null,
            resentFromId: input.resentFromId ?? null
        })
        .returning({ id: emailOutbox.id });
    if (!row) throw new Error('outbox row missing');
    outboxIds.push(row.id);
    return row.id;
}

/** Seeds one notification_log row, tracked for cleanup. */
async function seedLog(input: {
    readonly recipient: string;
    readonly type?: string;
    readonly templateId?: string | null;
    readonly status: string;
    readonly subject?: string;
    readonly metadata?: Record<string, unknown>;
    readonly sentAt?: Date | null;
}): Promise<string> {
    const db = getTestDb();
    const [row] = await db
        .insert(notificationLog)
        .values({
            type: input.type ?? 'password_reset_requested',
            channel: 'email',
            recipient: input.recipient,
            subject: input.subject ?? 'Subject kept',
            templateId: input.templateId ?? null,
            status: input.status,
            sentAt: input.sentAt ?? (input.status === 'sent' ? new Date() : null),
            metadata: input.metadata ?? {}
        })
        .returning({ id: notificationLog.id });
    if (!row) throw new Error('log row missing');
    logIds.push(row.id);
    return row.id;
}

/** Seeds one delivery notice, tracked for cleanup. */
async function seedNotice(input: {
    readonly recipient: string;
    readonly messageId: string;
    readonly event:
        | 'delivered'
        | 'deferred'
        | 'soft_bounce'
        | 'hard_bounce'
        | 'blocked'
        | 'invalid_email'
        | 'spam'
        | 'error';
    readonly reasonCode?: string | null;
    readonly occurredAt: Date;
    readonly receivedAt?: Date;
}): Promise<string> {
    const db = getTestDb();
    const [row] = await db
        .insert(mailDeliveryEvents)
        .values({
            provider: 'brevo',
            providerMessageId: input.messageId,
            recipient: input.recipient,
            event: input.event,
            reasonCode: input.reasonCode ?? null,
            occurredAt: input.occurredAt,
            receivedAt: input.receivedAt
        })
        .returning({ id: mailDeliveryEvents.id });
    if (!row) throw new Error('notice missing');
    noticeIds.push(row.id);
    return row.id;
}

/** Reads one page with the default filters. */
function listOnce(filter: Parameters<typeof outgoingMailModel.list>[0]) {
    return outgoingMailModel.list(filter);
}

describe('AC-F7b-1.1: one row per mail, newest first', () => {
    it('a queue mail with three attempts comes out once', async () => {
        // Arrange
        const outboxId = await seedOutbox({
            recipient: 'Once@Example.com',
            status: 'sent',
            attempts: 3
        });
        for (let attempt = 1; attempt <= 3; attempt++) {
            await seedLog({
                recipient: 'once@example.com',
                type: 'welcome_email',
                status: attempt < 3 ? 'failed' : 'sent',
                metadata: { source: 'email_outbox', outboxId, attempt }
            });
        }

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        const mine = page.items.filter((item) => item.id === `outbox:${outboxId}`);
        expect(mine).toHaveLength(1);
        expect(mine[0]?.attempts).toBe(3);
        expect(mine[0]?.source).toBe('queue');
        expect(page.total).toBe(1);
    });

    it('a row without `source` in its metadata shows as a notification mail', async () => {
        // Arrange: NotificationService writes no `source` at all.
        await seedLog({
            recipient: 'plain@example.com',
            status: 'sent',
            metadata: { userId: null }
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(page.total).toBe(1);
        expect(page.items[0]?.source).toBe('notification');
        expect(page.items[0]?.status).toBe('sent');
        expect(page.items[0]?.templateId).toBe('password_reset_requested');
    });

    it('an app-email row shows with the app origin', async () => {
        // Arrange
        await seedLog({
            recipient: 'app@example.com',
            status: 'sent',
            metadata: { source: 'app_email', messageId: null }
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(page.items[0]?.source).toBe('app');
    });

    it('the bounced rows born of the webhook are not mails and do not appear', async () => {
        // Arrange
        await seedLog({
            recipient: 'bounced@example.com',
            type: 'email_hard_bounce',
            status: 'bounced',
            subject: 'hard_bounce',
            metadata: { source: 'provider_webhook', kind: 'provider_bounce', provider: 'brevo' }
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(page.total).toBe(0);
        expect(page.items).toHaveLength(0);
    });

    it('orders the mails newest first', async () => {
        // Arrange
        await seedLog({ recipient: 'old@example.com', status: 'sent' });
        await seedOutbox({ recipient: 'new@example.com', status: 'pending' });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(page.items.map((item) => item.source)).toEqual(['queue', 'notification']);
    });
});

describe('AC-F7b-1.2: a mail still waiting shows with its attempts', () => {
    it('a pending mail without any log row appears waiting', async () => {
        // Arrange
        await seedOutbox({ recipient: 'pending@example.com', status: 'pending', attempts: 0 });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(page.total).toBe(1);
        expect(page.items[0]?.status).toBe('waiting');
        expect(page.items[0]?.attempts).toBe(0);
    });

    it('a retrying mail keeps its attempt count and a retrying status', async () => {
        // Arrange
        await seedOutbox({ recipient: 'retry@example.com', status: 'retry', attempts: 2 });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(page.items[0]?.status).toBe('retrying');
        expect(page.items[0]?.attempts).toBe(2);
    });
});

describe('the address search ignores the case and matches partially without an @', () => {
    it('equality on lower() finds the exact mail whatever the case', async () => {
        // Arrange
        await seedOutbox({ recipient: 'Mixed@Example.com', status: 'sent' });

        // Act
        const page = await listOnce({
            page: 1,
            pageSize: 25,
            recipient: 'mixed@EXAMPLE.com'
        });

        // Assert
        expect(page.total).toBe(1);
        expect(page.items[0]?.recipient).toBe('Mixed@Example.com');
    });

    it('a partial term without @ matches by ILIKE', async () => {
        // Arrange
        await seedOutbox({ recipient: 'Alguien@Example.com', status: 'sent' });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25, recipient: 'alguien' });

        // Assert
        expect(page.total).toBe(1);
    });

    it('a % in the term is a literal character, not a wildcard', async () => {
        // Arrange
        await seedOutbox({ recipient: 'percent@example.com', status: 'sent' });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25, recipient: 'percent%example' });

        // Assert
        expect(page.total).toBe(0);
    });
});

describe('the last notice by its own time names the status', () => {
    it('a delivered notice lifts the mail to delivered with the notice time', async () => {
        // Arrange
        const outboxId = await seedOutbox({
            recipient: 'delivered@example.com',
            status: 'sent',
            providerMessageId: '<msg-delivered@brevo>'
        });
        const deferredAt = new Date('2026-12-01T10:00:00.000Z');
        const deliveredAt = new Date('2026-12-01T12:00:00.000Z');
        await seedNotice({
            recipient: 'delivered@example.com',
            messageId: '<msg-delivered@brevo>',
            event: 'deferred',
            reasonCode: 'temporary',
            occurredAt: deferredAt
        });
        await seedNotice({
            recipient: 'delivered@example.com',
            messageId: '<msg-delivered@brevo>',
            event: 'delivered',
            occurredAt: deliveredAt
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        const mail = page.items.find((item) => item.id === `outbox:${outboxId}`);
        expect(mail?.status).toBe('delivered');
        expect(mail?.deliveryEvent).toBe('delivered');
        expect(mail?.deliveryAt?.toISOString()).toBe(deliveredAt.toISOString());
        expect(mail?.deliveryReason).toBeNull();
    });

    it('a blocked notice with our own code never shows the provider text', async () => {
        // Arrange
        await seedOutbox({
            recipient: 'blocked@example.com',
            status: 'sent',
            providerMessageId: '<msg-blocked@brevo>'
        });
        await seedNotice({
            recipient: 'blocked@example.com',
            messageId: '<msg-blocked@brevo>',
            event: 'blocked',
            reasonCode: 'rejected_as_spam',
            occurredAt: new Date('2026-12-01T09:00:00.000Z')
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(page.items[0]?.status).toBe('blocked');
        expect(page.items[0]?.deliveryReason).toBe('rejected_as_spam');
    });

    it('when two notices share an occurred_at, the later received_at wins', async () => {
        // Arrange: Brevo can deliver two notices within the same second. The tie
        // is broken by `received_at` (M1): the notice received later — seeded
        // second, so a tie-free scan would read it last — names the status.
        const outboxId = await seedOutbox({
            recipient: 'tie@example.com',
            status: 'sent',
            providerMessageId: '<msg-tie@brevo>'
        });
        const sameInstant = new Date('2026-12-01T12:00:00.000Z');
        await seedNotice({
            recipient: 'tie@example.com',
            messageId: '<msg-tie@brevo>',
            event: 'deferred',
            reasonCode: 'temporary',
            occurredAt: sameInstant,
            receivedAt: new Date('2026-12-01T12:00:01.000Z')
        });
        await seedNotice({
            recipient: 'tie@example.com',
            messageId: '<msg-tie@brevo>',
            event: 'delivered',
            occurredAt: sameInstant,
            receivedAt: new Date('2026-12-01T12:00:02.000Z')
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        const mail = page.items.find((item) => item.id === `outbox:${outboxId}`);
        expect(mail?.status).toBe('delivered');
        expect(mail?.deliveryEvent).toBe('delivered');
    });

    it('one message id with two recipients does not cross notices', async () => {
        // Arrange: the same message id went to two addresses; only one bounced.
        await seedOutbox({
            recipient: 'first@example.com',
            status: 'sent',
            providerMessageId: '<msg-two@brevo>'
        });
        await seedOutbox({
            recipient: 'second@example.com',
            status: 'sent',
            providerMessageId: '<msg-two@brevo>'
        });
        await seedNotice({
            recipient: 'second@example.com',
            messageId: '<msg-two@brevo>',
            event: 'hard_bounce',
            reasonCode: 'mailbox_not_found',
            occurredAt: new Date('2026-12-01T09:00:00.000Z')
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        const first = page.items.find((item) => item.recipient === 'first@example.com');
        const second = page.items.find((item) => item.recipient === 'second@example.com');
        expect(first?.status).toBe('sent');
        expect(first?.deliveryEvent).toBeNull();
        expect(second?.status).toBe('bounced');
        expect(second?.deliveryReason).toBe('mailbox_not_found');
    });
});

describe('the provider text never leaves the base', () => {
    it('a failed queue row shows the known marker only', async () => {
        // Arrange: the queue stores `marker: provider text`.
        await seedOutbox({
            recipient: 'failed@example.com',
            status: 'failed',
            lastError: 'undeliverable:hard_bounce: 550 5.1.1 see https://brevo.example/bounce?id=x'
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(page.items[0]?.status).toBe('failed');
        expect(page.items[0]?.errorMarker).toBe('undeliverable:hard_bounce');
        expect(JSON.stringify(page.items)).not.toContain('brevo.example');
    });

    it('an unknown last_error comes out as the unknown marker', async () => {
        // Arrange
        await seedOutbox({
            recipient: 'strange@example.com',
            status: 'failed',
            lastError: 'weird message with https://provider.example/link'
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(page.items[0]?.errorMarker).toBe('unknown');
        expect(JSON.stringify(page.items)).not.toContain('provider.example');
    });

    it('a sent queue mail hides the stale last_error of an earlier attempt', async () => {
        // Arrange: a resend succeeded and the queue kept the old `last_error`
        // (markSent does not clean it); the marker of the failed attempt is
        // history, not the row's current state.
        await seedOutbox({
            recipient: 'stale@example.com',
            status: 'sent',
            lastError: 'weird message with https://provider.example/link'
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(page.items[0]?.errorMarker).toBeNull();
        expect(JSON.stringify(page.items)).not.toContain('provider.example');
    });

    it('a retrying queue mail still shows its last_error marker', async () => {
        // Arrange
        await seedOutbox({
            recipient: 'retry-marker@example.com',
            status: 'retry',
            lastError: 'undeliverable:hard_bounce: 550 5.1.1 see https://brevo.example/bounce?id=y'
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(page.items[0]?.errorMarker).toBe('undeliverable:hard_bounce');
        expect(JSON.stringify(page.items)).not.toContain('brevo.example');
    });

    it('no row carries the queue payload', async () => {
        // Arrange
        await seedOutbox({ recipient: 'clean@example.com', status: 'pending' });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(JSON.stringify(page.items)).not.toContain('never-in-the-list');
        expect(Object.keys(page.items[0] ?? {})).not.toContain('payload');
    });
});

describe('the resendability of a row', () => {
    it('a failed queue row is resendable; a waiting one is not', async () => {
        // Arrange
        await seedOutbox({ recipient: 'resendable@example.com', status: 'failed' });
        await seedOutbox({ recipient: 'queued@example.com', status: 'pending' });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        const failed = page.items.find((item) => item.recipient === 'resendable@example.com');
        const waiting = page.items.find((item) => item.recipient === 'queued@example.com');
        expect(failed?.resendable).toBe(true);
        expect(failed?.resendBlockedReason).toBeNull();
        expect(waiting?.resendable).toBe(false);
        expect(waiting?.resendBlockedReason).toBe('still_queued');
    });

    it('a notification mail is never resendable', async () => {
        // Arrange
        await seedLog({ recipient: 'sent@example.com', status: 'sent' });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        expect(page.items[0]?.resendable).toBe(false);
        expect(page.items[0]?.resendBlockedReason).toBe('not_in_queue');
    });

    it('a sent queue mail keeps its resend button even when Brevo answered', async () => {
        // Arrange: the send itself succeeded (queue status `sent`); the provider's
        // notice for that message id arrives afterwards, the way Brevo sends it.
        // F7.48 allows resending a sent mail, and a soft bounce (mailbox full) is
        // exactly the case the resend button exists for.
        const outboxId = await seedOutbox({
            recipient: 'Sentbounce@Example.com',
            status: 'sent',
            providerMessageId: '<20261201T090000.123456@smtp-relay.mailin.fr>'
        });
        await seedNotice({
            recipient: 'sentbounce@example.com',
            messageId: '<20261201T090000.123456@smtp-relay.mailin.fr>',
            event: 'soft_bounce',
            reasonCode: 'mailbox_full',
            occurredAt: new Date('2026-12-01T09:05:00.000Z')
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert: the notice names the status, the queue names the button.
        const mail = page.items.find((item) => item.id === `outbox:${outboxId}`);
        expect(mail?.status).toBe('bounced');
        expect(mail?.resendable).toBe(true);
        expect(mail?.resendBlockedReason).toBeNull();
    });

    it('a resend carries the row it resends from', async () => {
        // Arrange
        const originalId = await seedOutbox({ recipient: 'orig@example.com', status: 'failed' });
        await seedOutbox({
            recipient: 'orig@example.com',
            status: 'pending',
            resentFromId: originalId,
            template: 'welcome_email'
        });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25 });

        // Assert
        const resend = page.items.find((item) => item.resentFromId === originalId);
        expect(resend).toBeDefined();
    });
});

describe('the filters and the page', () => {
    it('filters by status, source and template together', async () => {
        // Arrange
        await seedOutbox({
            recipient: 'combo-q@example.com',
            status: 'sent',
            template: 'welcome_email'
        });
        await seedLog({ recipient: 'combo-n@example.com', status: 'sent' });

        // Act
        const page = await listOnce({
            page: 1,
            pageSize: 25,
            status: 'sent',
            source: 'queue',
            templateId: 'welcome_email'
        });

        // Assert
        expect(page.total).toBe(1);
        expect(page.items[0]?.recipient).toBe('combo-q@example.com');
    });

    it('filters by the resolved status, not the stored one', async () => {
        // Arrange: a sent mail whose last notice says blocked.
        await seedOutbox({
            recipient: 'resolved@example.com',
            status: 'sent',
            providerMessageId: '<msg-resolved@brevo>'
        });
        await seedNotice({
            recipient: 'resolved@example.com',
            messageId: '<msg-resolved@brevo>',
            event: 'blocked',
            occurredAt: new Date('2026-12-01T09:00:00.000Z')
        });

        // Act
        const blocked = await listOnce({ page: 1, pageSize: 25, status: 'blocked' });
        const sent = await listOnce({ page: 1, pageSize: 25, status: 'sent' });

        // Assert
        expect(blocked.total).toBe(1);
        expect(sent.total).toBe(0);
    });

    it('a page beyond the end comes back empty with the total kept', async () => {
        // Arrange
        await seedOutbox({ recipient: 'paging@example.com', status: 'pending' });

        // Act
        const page = await listOnce({ page: 2, pageSize: 25 });

        // Assert
        expect(page.items).toHaveLength(0);
        expect(page.total).toBe(1);
        expect(page.page).toBe(2);
    });
});

describe('the recipientUserId filter', () => {
    it('finds the queue mails of one account', async () => {
        // Arrange
        const userId = await seedUser();
        await seedOutbox({
            recipient: 'user@example.com',
            status: 'pending',
            recipientUserId: userId
        });
        await seedOutbox({ recipient: 'other@example.com', status: 'pending' });

        // Act
        const page = await listOnce({ page: 1, pageSize: 25, recipientUserId: userId });

        // Assert
        expect(page.total).toBe(1);
        expect(page.items[0]?.recipientUserId).toBe(userId);
    });
});
