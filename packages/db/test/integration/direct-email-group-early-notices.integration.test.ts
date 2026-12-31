/**
 * HOS-3824 (AC-F7b-16.12): the notices stored before the id of their email, against real
 * PostgreSQL.
 */
import { DIRECT_EMAIL_GROUP_RATE_LIMIT } from '@repo/schemas';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { directEmailGroupSendModel as model } from '../../src/models/direct-email/directEmailGroupSend.model.ts';
import { selectEarlyNotices } from '../../src/models/direct-email/directEmailGroupSend.queries.ts';
import { DirectEmailRecipientModel } from '../../src/models/direct-email/directEmailRecipient.model.ts';
import { DirectEmailSuppressionModel } from '../../src/models/direct-email/directEmailSuppression.model.ts';
import { mailDeliveryEventModel } from '../../src/models/email-outbox/mail-delivery-event.model.ts';
import { directEmailMessages } from '../../src/schemas/direct-email/direct_email_message.dbschema.ts';
import {
    directEmailGroupAttempts,
    directEmailRecipients
} from '../../src/schemas/direct-email/direct_email_recipient.dbschema.ts';
import {
    type MailDeliveryEventKind,
    mailDeliveryEvents
} from '../../src/schemas/email-outbox/mail_delivery_event.dbschema.ts';
import { createGroupSend } from './direct-email-group.fixtures.ts';
import { closeTestPool, getTestDb } from './helpers.ts';

const NOW = new Date('2026-12-20T12:00:00.000Z');
const at = (seconds: number) => new Date(NOW.getTime() + seconds * 1_000);
const HOUR_AGO = at(-3_600);
const db = getTestDb();
const recipients = new DirectEmailRecipientModel();

beforeEach(async () => {
    setDb(db);
    await db.delete(directEmailMessages);
    await db.delete(mailDeliveryEvents);
});
afterAll(async () => {
    await db.delete(directEmailMessages);
    await db.delete(mailDeliveryEvents);
    await closeTestPool();
});

type Person = Partial<typeof directEmailRecipients.$inferInsert>;

/** One person of a finished send, `<id-n>`, whose email the provider accepted. */
async function sentPerson(
    person: Person = {},
    attempt: { readonly attemptedAt?: Date; readonly outcome?: 'accepted' | 'uncertain' } = {}
) {
    const messageId = await createGroupSend({ people: 0, status: 'done' });
    const providerMessageId = `<${crypto.randomUUID()}@brevo>`;
    const email = `${crypto.randomUUID()}@example.test`;
    const [row] = await db
        .insert(directEmailRecipients)
        .values({
            messageId,
            email,
            optOutToken: crypto.randomUUID(),
            status: 'sent',
            providerMessageId,
            sentAt: NOW,
            ...person
        })
        .returning();
    if (!row) throw new Error('No person');
    await db.insert(directEmailGroupAttempts).values({
        messageId,
        recipientId: row.id,
        attemptedAt: attempt.attemptedAt ?? NOW,
        outcome: attempt.outcome ?? 'accepted'
    });
    return { id: row.id, email: row.email, providerMessageId };
}

const notice = (
    person: { readonly email: string; readonly providerMessageId: string },
    event: MailDeliveryEventKind,
    occurredAt = NOW
) =>
    mailDeliveryEventModel.record({
        provider: 'brevo',
        providerMessageId: person.providerMessageId,
        recipient: person.email,
        event,
        occurredAt
    });

const find = (limit = 200) => model.findEarlyNotices({ since: HOUR_AGO, limit });

/** Applies what is found, as the engine does. */
const applyAll = async (limit?: number) => {
    const found = await find(limit);
    for (const early of found) await recipients.applyProviderEvent(early);
    return found.length;
};

const personOf = async (id: string) =>
    (await db.select().from(directEmailRecipients).where(eq(directEmailRecipients.id, id)))[0];

describe('findEarlyNotices', () => {
    it('finds the notice by the id of the provider and the address, whatever its case', async () => {
        const person = await sentPerson({ email: 'Laura.Vega@Example.test' });
        await notice(person, 'delivered', at(-5));

        expect(await find()).toEqual([
            { providerMessageId: person.providerMessageId, event: 'delivered', at: at(-5) }
        ]);
        await applyAll();
        expect(await personOf(person.id)).toMatchObject({
            status: 'delivered',
            deliveredAt: at(-5)
        });
        expect(await find()).toEqual([]);
    });

    it('ignores another address, another id, and kinds that do not move a person', async () => {
        const person = await sentPerson();
        await notice({ ...person, email: 'other@example.test' }, 'delivered');
        await notice({ ...person, providerMessageId: '<other@brevo>' }, 'delivered');
        for (const event of ['deferred', 'blocked', 'invalid_email', 'spam', 'error'] as const) {
            await notice(person, event);
        }
        expect(await find()).toEqual([]);
    });

    it('returns them in the order they happened, and in the order they arrived on a tie', async () => {
        const person = await sentPerson();
        await notice(person, 'soft_bounce', at(-10));
        await notice(person, 'hard_bounce', at(-10));
        await notice(person, 'delivered', at(-20));

        expect((await find()).map(({ event }) => event)).toEqual([
            'delivered',
            'soft_bounce',
            'hard_bounce'
        ]);
    });

    it('does not read again what is applied, so a full page never hides the ones behind', async () => {
        const people = [];
        for (let i = 0; i < 5; i++) {
            const person = await sentPerson();
            // A soft bounce leaves the person in `sent`: only the date tells it was applied.
            await notice(person, 'soft_bounce', at(-100 + i));
            people.push(person);
        }
        const last = await sentPerson();
        await notice(last, 'delivered', at(-1));

        expect([
            await applyAll(2),
            await applyAll(2),
            await applyAll(2),
            await applyAll(2)
        ]).toEqual([2, 2, 2, 0]);
        expect((await personOf(last.id))?.status).toBe('delivered');
        for (const { id } of people) {
            expect(await personOf(id)).toMatchObject({
                status: 'sent',
                bouncedAt: expect.any(Date)
            });
        }
    });

    it('still finds a hard bounce or a delivery of somebody another event already moved', async () => {
        const delivered = await sentPerson({ status: 'delivered', deliveredAt: at(-30) });
        await notice(delivered, 'hard_bounce', at(-20));
        const opened = await sentPerson({ status: 'opened', openedAt: at(-5) });
        await notice(opened, 'delivered', at(-10));

        expect(await applyAll()).toBe(2);
        expect((await personOf(delivered.id))?.status).toBe('bounced');
        expect(await personOf(opened.id)).toMatchObject({
            status: 'opened',
            deliveredAt: at(-10)
        });
        expect(await find()).toEqual([]);
    });

    it('leaves out who bounced, who is unconfirmed and who was sent over an hour ago', async () => {
        await notice(await sentPerson({ status: 'bounced' }), 'hard_bounce');
        await notice(
            await sentPerson(
                { status: 'sending', failureKind: 'uncertain' },
                { outcome: 'uncertain' }
            ),
            'delivered'
        );
        await notice(await sentPerson({}, { attemptedAt: at(-3_601) }), 'delivered');
        const justInside = await sentPerson({}, { attemptedAt: HOUR_AGO });
        await notice(justInside, 'delivered');

        expect((await find()).map(({ providerMessageId }) => providerMessageId)).toEqual([
            justInside.providerMessageId
        ]);
    });

    it('can use an index on each table', async () => {
        const plan = await db.transaction(async (tx) => {
            await tx.execute(sql`SET LOCAL enable_seqscan = off`);
            const query = selectEarlyNotices(tx as never, {
                since: HOUR_AGO,
                limit: DIRECT_EMAIL_GROUP_RATE_LIMIT
            }) as unknown as { getSQL: () => ReturnType<typeof sql> };
            return tx.execute(sql`EXPLAIN ${query.getSQL()}`);
        });
        expect(JSON.stringify(plan.rows)).toContain('direct_email_group_attempt_at_idx');
        expect(JSON.stringify(plan.rows)).not.toContain('Seq Scan');
    });
});

describe('insertIfAbsent of the suppressions', () => {
    it('fails without the address in the error', async () => {
        const email = 'laura.vega@example.test';
        const failure = await new DirectEmailSuppressionModel()
            .insertIfAbsent({ email, reason: 'nope' as never, createdBy: null })
            .catch((error: unknown) => error as Error & { cause?: unknown });

        expect(failure).toBeInstanceOf(Error);
        expect((failure as Error).message).toContain('SQLSTATE');
        expect(`${(failure as Error).message} ${JSON.stringify(failure)}`).not.toContain(email);
    });
});
