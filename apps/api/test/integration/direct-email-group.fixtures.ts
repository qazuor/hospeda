/** A group send with real accounts and a fake Brevo, for the integration tests that run it. */
import {
    directEmailMessages,
    directEmailRecipients,
    directEmailSuppressions,
    eq,
    getDb,
    mailDeliveryEvents,
    users
} from '@repo/db';
import type { DirectEmailMailerPort } from '@repo/service-core';
import { vi } from 'vitest';

/** Inserts a queued send to `people` accounts that can be written to. */
export async function createGroupSend(people: number): Promise<string> {
    const db = getDb();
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
    return message.id;
}

/** The people of a send. */
export const recipientsOf = (messageId: string) =>
    getDb()
        .select()
        .from(directEmailRecipients)
        .where(eq(directEmailRecipients.messageId, messageId));

/** Id the fake Brevo gives to the email of an address. */
export const brevoIdOf = (email: string) => `<${email}@brevo>`;

/** Accepts every email. `onSend` runs before it answers, so before the id is saved. */
export function fakeBrevo(onSend: (email: string) => Promise<unknown> = async () => undefined) {
    return {
        send: vi.fn<DirectEmailMailerPort['send']>(async ({ to }) => {
            await onSend(to);
            return { success: true, messageId: brevoIdOf(to) };
        })
    };
}

/** Removes every direct email, its suppressions and the stored notices. */
export async function cleanGroupSends(): Promise<void> {
    const db = getDb();
    await db.delete(directEmailMessages);
    await db.delete(directEmailSuppressions);
    await db.delete(mailDeliveryEvents);
}
