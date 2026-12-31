/** A group send with real accounts, for the integration tests that send and stop it. */
import {
    asc,
    directEmailGroupAttempts,
    directEmailMessages,
    directEmailRecipients,
    eq,
    users
} from '@repo/db';
import { getServiceTestDb } from './helpers.js';

const db = getServiceTestDb();

/** Inserts a queued send to `people` accounts that can be written to. */
export async function createGroupSend(people: number): Promise<{
    readonly messageId: string;
    /** Addresses, sorted. */
    readonly emails: readonly string[];
}> {
    const accounts = await db
        .insert(users)
        .values(
            Array.from({ length: people + 1 }, () => ({
                email: `group-${crypto.randomUUID()}@example.test`,
                emailVerified: true
            }))
        )
        .returning({ id: users.id, email: users.email });
    const [sender, ...reached] = accounts;
    if (!sender) throw new Error('No sender');
    const [message] = await db
        .insert(directEmailMessages)
        .values({
            subject: 'Asunto',
            bodyJson: { type: 'doc', content: [{ type: 'text', text: 'Hola' }] },
            sentBy: sender.id,
            fromEmail: 'from@example.test',
            fromName: 'Laura de Hospeda',
            replyToEmail: 'reply@example.test',
            idempotencyKey: crypto.randomUUID(),
            segmentKey: 'venue_published',
            groupStatus: 'queued',
            audienceTotal: people
        })
        .returning({ id: directEmailMessages.id });
    if (!message) throw new Error('No message');
    await db.insert(directEmailRecipients).values(
        reached.map(({ id, email }) => ({
            messageId: message.id,
            userId: id,
            email: email as string,
            optOutToken: crypto.randomUUID(),
            status: 'pending' as const
        }))
    );
    return { messageId: message.id, emails: reached.map(({ email }) => email as string).sort() };
}

/** The people of a send, in the order they are taken. */
export const recipientsOf = (messageId: string) =>
    db
        .select()
        .from(directEmailRecipients)
        .where(eq(directEmailRecipients.messageId, messageId))
        .orderBy(asc(directEmailRecipients.id));

/** Status of every person of a send, sorted. */
export const statusesOf = async (messageId: string) =>
    (await recipientsOf(messageId)).map(({ status }) => status).sort();

/** The attempts of a send, oldest first. */
export const attemptsOf = (messageId: string) =>
    db
        .select()
        .from(directEmailGroupAttempts)
        .where(eq(directEmailGroupAttempts.messageId, messageId))
        .orderBy(asc(directEmailGroupAttempts.attemptedAt));

/** The row of a send. */
export const messageOf = async (id: string) =>
    (await db.select().from(directEmailMessages).where(eq(directEmailMessages.id, id)))[0];
