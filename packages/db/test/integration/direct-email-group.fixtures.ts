/** Rows and races shared by the integration tests of a direct email to a group. */
import { asc, eq } from 'drizzle-orm';
import { directEmailMessages } from '../../src/schemas/direct-email/direct_email_message.dbschema.ts';
import {
    directEmailGroupAttempts,
    directEmailRecipients
} from '../../src/schemas/direct-email/direct_email_recipient.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { getTestDb, getTestPool, testData } from './helpers.ts';

const db = getTestDb();

/** Inserts a group send with `people` waiting. Only one can be active at a time. */
export async function createGroupSend(input: {
    readonly people: number;
    readonly status?: 'queued' | 'done';
}): Promise<string> {
    const user = testData.user();
    await db.insert(users).values(user);
    const [message] = await db
        .insert(directEmailMessages)
        .values({
            subject: 'Group send',
            bodyJson: {},
            sentBy: user.id,
            fromEmail: 'from@example.test',
            replyToEmail: 'reply@example.test',
            idempotencyKey: crypto.randomUUID(),
            segmentKey: 'venue_published',
            groupStatus: input.status ?? 'queued',
            audienceTotal: input.people
        })
        .returning({ id: directEmailMessages.id });
    if (!message) throw new Error('No message');
    if (input.people > 0) {
        await db.insert(directEmailRecipients).values(
            Array.from({ length: input.people }, (_, i) => ({
                messageId: message.id,
                email: `p${i}@example.test`,
                optOutToken: crypto.randomUUID(),
                status: 'pending' as const
            }))
        );
    }
    return message.id;
}

/** Status of every person of a send, sorted. */
export const recipientStatuses = async (messageId: string) =>
    (
        await db
            .select({ status: directEmailRecipients.status })
            .from(directEmailRecipients)
            .where(eq(directEmailRecipients.messageId, messageId))
            .orderBy(asc(directEmailRecipients.status))
    ).map(({ status }) => status);

/** The row of a send. */
export const messageOf = async (id: string) =>
    (await db.select().from(directEmailMessages).where(eq(directEmailMessages.id, id)))[0];

/** The attempts of a send. */
export const attemptsOf = (messageId: string) =>
    db
        .select()
        .from(directEmailGroupAttempts)
        .where(eq(directEmailGroupAttempts.messageId, messageId));

/** Waits until `amount` connections of this database wait for a lock. */
async function waitForBlocked(amount: number): Promise<void> {
    for (let i = 0; i < 200; i++) {
        const { rows } = await getTestPool().query<{ blocked: number }>(
            `SELECT count(*)::int AS blocked FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock'`
        );
        if ((rows[0]?.blocked ?? 0) >= amount) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Nobody waited for the lock');
}

/** Starts `work` while another connection holds the row of the message, then lets it go. */
export async function overlapping<T extends readonly unknown[]>(
    messageId: string,
    start: () => { readonly [K in keyof T]: Promise<T[K]> },
    meanwhile: (tx: DrizzleClient) => Promise<unknown> = async () => undefined
): Promise<T> {
    let pending: Promise<T> | undefined;
    await db.transaction(async (tx) => {
        await tx
            .select()
            .from(directEmailMessages)
            .where(eq(directEmailMessages.id, messageId))
            .for('update');
        const started = start();
        pending = Promise.all(started) as unknown as Promise<T>;
        pending.catch(() => undefined);
        await waitForBlocked(started.length);
        await meanwhile(tx as DrizzleClient);
    });
    return pending as Promise<T>;
}
