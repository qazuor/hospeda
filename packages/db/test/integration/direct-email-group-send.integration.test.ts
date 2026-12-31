/**
 * HOS-3825 (AC-F7b-16.5, 16.6, 16.9): the transitions of a group send, against real PostgreSQL.
 * The calls that overlap run on their own connections of the pool.
 */
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import {
    DIRECT_EMAIL_GROUP_RATE_LIMIT,
    directEmailGroupSendModel as model
} from '../../src/models/direct-email/directEmailGroupSend.model.ts';
import { directEmailMessages } from '../../src/schemas/direct-email/direct_email_message.dbschema.ts';
import {
    directEmailGroupAttempts,
    directEmailRecipients
} from '../../src/schemas/direct-email/direct_email_recipient.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, getTestDb, getTestPool, testData } from './helpers.ts';

const NOW = new Date('2026-12-20T12:00:00.000Z');
const at = (ms: number) => new Date(NOW.getTime() + ms);
const LEASE_MS = 300_000;
const db = getTestDb();

/** Only one group send can be active: each test starts without any. */
beforeEach(async () => {
    setDb(db);
    await db.delete(directEmailMessages);
});
afterAll(async () => {
    await db.delete(directEmailMessages);
    await closeTestPool();
});

async function groupSend(input: {
    readonly people: number;
    readonly status?: 'queued' | 'done';
}): Promise<string> {
    const user = testData.user();
    await db.insert(users).values(user);
    const [message] = await db
        .insert(directEmailMessages)
        .values({
            subject: 'HOS-3825',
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

const acquire = (owner: string, now = NOW) => model.acquire({ owner, leaseMs: LEASE_MS, now });

/** A send taken by run `a`. */
async function held(people: number): Promise<string> {
    const messageId = await groupSend({ people });
    expect(await acquire('a')).toEqual({ messageId });
    return messageId;
}

async function claimed(messageId: string, now = NOW) {
    const result = await model.claimNext({ messageId, owner: 'a', now });
    if (result.status !== 'claimed') throw new Error(`Not claimed: ${result.status}`);
    return result;
}

const statuses = async (messageId: string) =>
    (
        await db
            .select({ status: directEmailRecipients.status })
            .from(directEmailRecipients)
            .where(eq(directEmailRecipients.messageId, messageId))
            .orderBy(asc(directEmailRecipients.status))
    ).map(({ status }) => status);

const messageOf = async (id: string) =>
    (await db.select().from(directEmailMessages).where(eq(directEmailMessages.id, id)))[0];

const attemptsOf = (messageId: string) =>
    db
        .select()
        .from(directEmailGroupAttempts)
        .where(eq(directEmailGroupAttempts.messageId, messageId));

async function recordAttempts(messageId: string, amount: number, at: Date): Promise<void> {
    const [recipient] = await db
        .select({ id: directEmailRecipients.id })
        .from(directEmailRecipients)
        .where(eq(directEmailRecipients.messageId, messageId))
        .limit(1);
    if (!recipient) throw new Error('No recipient');
    await db.insert(directEmailGroupAttempts).values(
        Array.from({ length: amount }, () => ({
            messageId,
            recipientId: recipient.id,
            attemptedAt: at,
            outcome: 'accepted' as const
        }))
    );
}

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
async function overlapping<T extends readonly unknown[]>(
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

describe('acquire', () => {
    it('moves a queued send to sending with a lease', async () => {
        const messageId = await held(1);
        expect(await messageOf(messageId)).toMatchObject({
            groupStatus: 'sending',
            lockedBy: 'a',
            lockedUntil: at(LEASE_MS)
        });
    });

    it('gives the send to one of two runs that start together', async () => {
        const messageId = await groupSend({ people: 1 });
        const results = await overlapping<[unknown, unknown]>(messageId, () => [
            acquire('a'),
            acquire('b')
        ]);
        expect(results.filter(Boolean)).toEqual([{ messageId }]);
    });

    it('takes over a send only once its lease expired', async () => {
        const messageId = await held(1);
        expect(await acquire('b', at(LEASE_MS - 1))).toBeNull();
        expect(await acquire('b', at(LEASE_MS))).toEqual({ messageId });
        expect((await messageOf(messageId))?.lockedBy).toBe('b');
    });

    it('ignores sends that are over and emails typed by hand', async () => {
        const messageId = await held(1);
        await model.stop({ messageId, reason: 'manual', now: NOW });
        await groupSend({ people: 1, status: 'done' });
        const { id: _id, ...manual } = (await messageOf(messageId)) as NonNullable<
            Awaited<ReturnType<typeof messageOf>>
        >;
        await db.insert(directEmailMessages).values({
            ...manual,
            idempotencyKey: crypto.randomUUID(),
            segmentKey: null,
            groupStatus: null
        });
        expect(await acquire('b')).toBeNull();
    });
});

describe('claimNext', () => {
    it('hands out a person with their attempt, and says when nobody is left', async () => {
        const messageId = await held(1);
        const { attemptId, recipient } = await claimed(messageId);

        expect(recipient).toMatchObject({ email: 'p0@example.test', userId: null });
        expect(recipient.optOutToken).toBeTruthy();
        expect(await statuses(messageId)).toEqual(['sending']);
        expect(await attemptsOf(messageId)).toEqual([
            { id: attemptId, messageId, recipientId: recipient.id, attemptedAt: NOW, outcome: null }
        ]);
        expect(await model.claimNext({ messageId, owner: 'a', now: NOW })).toEqual({
            status: 'empty'
        });
    });

    it('never gives the same person to two calls at once', async () => {
        const messageId = await held(3);
        const claim = () => model.claimNext({ messageId, owner: 'a', now: NOW });
        const results = await overlapping<
            [Awaited<ReturnType<typeof claim>>, Awaited<ReturnType<typeof claim>>]
        >(messageId, () => [claim(), claim()]);

        const ids = results.map((result) =>
            result.status === 'claimed' ? result.recipient.id : result.status
        );
        expect(new Set(ids).size).toBe(2);
        expect(await statuses(messageId)).toEqual(['pending', 'sending', 'sending']);
        expect(await attemptsOf(messageId)).toHaveLength(2);
    });

    it('does not pass the limit with two batches in the same minute, even at once', async () => {
        const messageId = await held(4);
        await recordAttempts(messageId, DIRECT_EMAIL_GROUP_RATE_LIMIT - 1, at(-59_999));
        const claim = () => model.claimNext({ messageId, owner: 'a', now: NOW });

        const results = await overlapping<
            [Awaited<ReturnType<typeof claim>>, Awaited<ReturnType<typeof claim>>]
        >(messageId, () => [claim(), claim()]);

        expect(results.map(({ status }) => status).sort()).toEqual(['claimed', 'rate_limited']);
        expect(await attemptsOf(messageId)).toHaveLength(50);
        expect((await model.claimNext({ messageId, owner: 'a', now: at(1) })).status).toBe(
            'claimed'
        );
    });

    it('counts twice a person attempted twice', async () => {
        const messageId = await held(2);
        await recordAttempts(messageId, DIRECT_EMAIL_GROUP_RATE_LIMIT - 2, NOW);
        const { recipient } = await claimed(messageId);
        // What F7.90e does when the provider says it is going too fast.
        await db
            .update(directEmailRecipients)
            .set({ status: 'pending' })
            .where(eq(directEmailRecipients.id, recipient.id));
        await claimed(messageId);

        expect(await model.claimNext({ messageId, owner: 'a', now: NOW })).toEqual({
            status: 'rate_limited'
        });
    });

    it('counts the attempts of a send that already ended', async () => {
        const ended = await groupSend({ people: 1, status: 'done' });
        await recordAttempts(ended, DIRECT_EMAIL_GROUP_RATE_LIMIT, at(-30_000));
        const messageId = await held(1);

        expect(await model.claimNext({ messageId, owner: 'a', now: NOW })).toEqual({
            status: 'rate_limited'
        });
        expect((await model.claimNext({ messageId, owner: 'a', now: at(30_000) })).status).toBe(
            'claimed'
        );
    });

    it('answers lost to a run whose lease expired, even if nobody else took the send', async () => {
        const messageId = await held(1);
        expect(await model.claimNext({ messageId, owner: 'a', now: at(LEASE_MS) })).toEqual({
            status: 'lost'
        });
        expect(await statuses(messageId)).toEqual(['pending']);
        expect(await attemptsOf(messageId)).toHaveLength(0);
    });

    it('answers lost to a run that another one replaced, and for a send nobody took', async () => {
        const messageId = await groupSend({ people: 1 });
        const claim = (owner: string) => model.claimNext({ messageId, owner, now: NOW });
        expect(await claim('a')).toEqual({ status: 'lost' });
        await acquire('b');
        expect(await claim('a')).toEqual({ status: 'lost' });
        expect((await claim('b')).status).toBe('claimed');
    });

    it('never puts back in the queue whoever a dead run left in sending', async () => {
        const messageId = await held(2);
        const first = await claimed(messageId);
        const later = at(10 * LEASE_MS);
        expect(await acquire('b', later)).toEqual({ messageId });

        const second = await model.claimNext({ messageId, owner: 'b', now: later });
        expect(second.status === 'claimed' && second.recipient.id !== first.recipient.id).toBe(
            true
        );
        expect(await model.claimNext({ messageId, owner: 'b', now: later })).toEqual({
            status: 'empty'
        });
        expect(await statuses(messageId)).toEqual(['sending', 'sending']);
    });
});

describe('finish', () => {
    const finish = (messageId: string, owner = 'a', now = NOW) =>
        model.finish({ messageId, owner, now });

    it('ends a send only when nobody is waiting', async () => {
        const messageId = await held(1);
        expect(await finish(messageId)).toBe(false);
        expect((await messageOf(messageId))?.groupStatus).toBe('sending');
        await claimed(messageId);
        expect(await finish(messageId)).toBe(true);
        expect(await messageOf(messageId)).toMatchObject({
            groupStatus: 'done',
            finishedAt: NOW,
            lockedBy: null,
            lockedUntil: null
        });
    });

    it('does not end a send that is not sending, or that the run no longer holds', async () => {
        const messageId = await groupSend({ people: 0 });
        expect(await finish(messageId)).toBe(false);
        await acquire('a');
        expect(await finish(messageId, 'b')).toBe(false);
        expect(await finish(messageId, 'a', at(LEASE_MS))).toBe(false);
        expect((await messageOf(messageId))?.groupStatus).toBe('sending');
    });

    it('does not overwrite a stop that lands first', async () => {
        const messageId = await held(0);
        const [finished] = await overlapping<[boolean]>(
            messageId,
            () => [finish(messageId)],
            (tx) => model.stop({ messageId, reason: 'manual', now: NOW, tx })
        );
        expect(finished).toBe(false);
        expect(await messageOf(messageId)).toMatchObject({
            groupStatus: 'stopped',
            stopReason: 'manual'
        });
    });
});

describe('stop', () => {
    it('leaves alone who is on their way and marks the rest as not sent', async () => {
        const messageId = await held(3);
        await claimed(messageId);
        const other = await groupSend({ people: 1, status: 'done' });

        expect(await model.stop({ messageId, reason: 'manual', now: NOW })).toBe(true);

        expect((await statuses(messageId)).sort()).toEqual(['not_sent', 'not_sent', 'sending']);
        expect(await statuses(other)).toEqual(['pending']);
        expect(await messageOf(messageId)).toMatchObject({
            groupStatus: 'stopped',
            stopReason: 'manual',
            finishedAt: NOW,
            lockedBy: null
        });
        expect(await acquire('b', at(LEASE_MS))).toBeNull();
    });

    it('lets nobody else out when it lands while a claim waits', async () => {
        const messageId = await held(2);
        await claimed(messageId);
        const [claim] = await overlapping<[{ readonly status: string }]>(
            messageId,
            () => [model.claimNext({ messageId, owner: 'a', now: NOW })],
            (tx) => model.stop({ messageId, reason: 'manual', now: NOW, tx })
        );
        expect(claim).toEqual({ status: 'lost' });
        expect(await attemptsOf(messageId)).toHaveLength(1);
        expect((await statuses(messageId)).sort()).toEqual(['not_sent', 'sending']);
    });

    it('stops a send still in the queue, and only once', async () => {
        const messageId = await groupSend({ people: 1 });
        expect(await model.stop({ messageId, reason: 'manual' })).toBe(true);
        expect(await model.stop({ messageId, reason: 'other' })).toBe(false);
        expect((await messageOf(messageId))?.stopReason).toBe('manual');
    });

    it('does not touch a send that ended', async () => {
        const messageId = await groupSend({ people: 1, status: 'done' });
        expect(await model.stop({ messageId, reason: 'manual' })).toBe(false);
        expect(await statuses(messageId)).toEqual(['pending']);
        expect((await messageOf(messageId))?.groupStatus).toBe('done');
    });
});
