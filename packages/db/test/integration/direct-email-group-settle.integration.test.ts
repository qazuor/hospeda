/**
 * HOS-3826 (AC-F7b-16.5, 16.9, 16.10): the result of each attempt of a group send and the
 * automatic brake, against real PostgreSQL.
 */
import { DIRECT_EMAIL_GROUP_RATE_LIMIT } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDb } from '../../src/client.ts';
import {
    type DirectEmailAttemptResult,
    directEmailGroupSendModel as model
} from '../../src/models/direct-email/directEmailGroupSend.model.ts';
import { DirectEmailRecipientModel } from '../../src/models/direct-email/directEmailRecipient.model.ts';
import { directEmailMessages } from '../../src/schemas/direct-email/direct_email_message.dbschema.ts';
import {
    directEmailGroupAttempts,
    directEmailRecipients
} from '../../src/schemas/direct-email/direct_email_recipient.dbschema.ts';
import {
    attemptsOf,
    createGroupSend,
    messageOf,
    overlapping,
    recipientStatuses
} from './direct-email-group.fixtures.ts';
import { closeTestPool, getTestDb } from './helpers.ts';

const NOW = new Date('2026-12-20T12:00:00.000Z');
const at = (ms: number) => new Date(NOW.getTime() + ms);
const LEASE_MS = 300_000;
const ACCEPTED = { outcome: 'accepted', providerMessageId: '<id@brevo>' } as const;
const REJECTED = { outcome: 'rejected' } as const;
const RATE_LIMITED = { outcome: 'rate_limited' } as const;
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

/** A send taken by run `a`. */
async function held(people: number): Promise<string> {
    const messageId = await createGroupSend({ people });
    expect(await model.acquire({ owner: 'a', leaseMs: LEASE_MS, now: NOW })).toEqual({ messageId });
    return messageId;
}

const claim = (messageId: string, now = NOW) => model.claimNext({ messageId, owner: 'a', now });

/** Takes the next person; what `settle` needs to name that attempt. */
async function claimed(messageId: string, now = NOW) {
    const result = await claim(messageId, now);
    if (result.status !== 'claimed') throw new Error(`Not claimed: ${result.status}`);
    return { recipientId: result.recipient.id, attemptId: result.attemptId };
}

/** Takes and settles one person per result, a millisecond apart. `null`: the process died. */
async function run(
    messageId: string,
    results: readonly (DirectEmailAttemptResult | null)[],
    from = 0
) {
    const settled = [];
    for (const [i, result] of results.entries()) {
        const now = at(from + i);
        const attempt = await claimed(messageId, now);
        settled.push(result ? await model.settle({ ...attempt, ...result, now }) : null);
    }
    return settled;
}

const times = <T>(amount: number, value: T): T[] => Array.from({ length: amount }, () => value);

const personOf = async (recipientId: string) =>
    (
        await db
            .select()
            .from(directEmailRecipients)
            .where(eq(directEmailRecipients.id, recipientId))
    )[0];

const outcomeOf = async (attemptId: string) =>
    (
        await db
            .select({ outcome: directEmailGroupAttempts.outcome })
            .from(directEmailGroupAttempts)
            .where(eq(directEmailGroupAttempts.id, attemptId))
    )[0]?.outcome;

describe('settle: what each result writes', () => {
    it.each<[string, DirectEmailAttemptResult, Record<string, unknown>]>([
        ['rejected', REJECTED, { status: 'failed', failureKind: 'rejected' }],
        ['uncertain', { outcome: 'uncertain' }, { status: 'sending', failureKind: 'uncertain' }],
        ['rate_limited', RATE_LIMITED, { status: 'pending', failureKind: null }],
        [
            'opted out',
            { outcome: 'skipped', reason: 'opted_out' },
            { status: 'suppressed', failureKind: null }
        ],
        [
            'not allowed',
            { outcome: 'skipped', reason: 'not_allowed' },
            { status: 'not_sent', failureKind: null }
        ]
    ])('%s', async (_case, result, expected) => {
        const messageId = await held(1);
        const attempt = await claimed(messageId);

        expect(await model.settle({ ...attempt, ...result, now: at(5) })).toEqual({
            recorded: true,
            stopped: false
        });

        expect(await personOf(attempt.recipientId)).toMatchObject({
            ...expected,
            sentAt: null,
            providerMessageId: null
        });
        expect(await outcomeOf(attempt.attemptId)).toBe(result.outcome);
    });

    it('keeps the id of the provider of an accepted email, so its webhook finds the person', async () => {
        const messageId = await held(2);
        const attempt = await claimed(messageId);

        await model.settle({ ...attempt, ...ACCEPTED, now: at(5) });

        expect(await personOf(attempt.recipientId)).toMatchObject({
            status: 'sent',
            sentAt: at(5),
            providerMessageId: '<id@brevo>',
            failureKind: null
        });
        expect((await recipientStatuses(messageId)).sort()).toEqual(['pending', 'sent']);
        const delivered = await new DirectEmailRecipientModel().applyProviderEvent({
            providerMessageId: '<id@brevo>',
            event: 'delivered',
            at: at(6)
        });
        expect(delivered).toMatchObject({ id: attempt.recipientId, status: 'delivered' });
    });

    it('accepts an email whose provider gave no id', async () => {
        const attempt = await claimed(await held(1));
        await model.settle({
            ...attempt,
            outcome: 'accepted',
            providerMessageId: null,
            now: NOW
        });
        expect(await personOf(attempt.recipientId)).toMatchObject({
            status: 'sent',
            providerMessageId: null
        });
    });
});

describe('settle: which result counts', () => {
    it.each<DirectEmailAttemptResult>([
        ACCEPTED,
        { outcome: 'uncertain' }
    ])('never overwrites a stored $outcome', async (first) => {
        const attempt = await claimed(await held(1));
        await model.settle({ ...attempt, ...first, now: NOW });
        const before = await personOf(attempt.recipientId);

        expect(await model.settle({ ...attempt, ...REJECTED, now: at(1) })).toEqual({
            recorded: false,
            stopped: false
        });

        expect(await personOf(attempt.recipientId)).toEqual(before);
        expect(await outcomeOf(attempt.attemptId)).toBe(first.outcome);
    });

    it('ignores the attempt of another person', async () => {
        const messageId = await held(2);
        const first = await claimed(messageId);
        const second = await claimed(messageId, at(1));

        const crossed = { recipientId: first.recipientId, attemptId: second.attemptId };
        expect((await model.settle({ ...crossed, ...ACCEPTED, now: NOW })).recorded).toBe(false);

        expect(await recipientStatuses(messageId)).toEqual(['sending', 'sending']);
        expect((await attemptsOf(messageId)).map(({ outcome }) => outcome)).toEqual([null, null]);
    });

    it('ignores the result of somebody who is no longer being sent to', async () => {
        const attempt = await claimed(await held(1));
        await db
            .update(directEmailRecipients)
            .set({ status: 'suppressed' })
            .where(eq(directEmailRecipients.id, attempt.recipientId));

        expect((await model.settle({ ...attempt, ...ACCEPTED, now: NOW })).recorded).toBe(false);
        expect((await personOf(attempt.recipientId))?.status).toBe('suppressed');
        expect(await outcomeOf(attempt.attemptId)).toBeNull();
    });

    it('ignores an old attempt of somebody who is being attempted again', async () => {
        const messageId = await held(1);
        const first = await claimed(messageId);
        await model.settle({ ...first, ...RATE_LIMITED, now: NOW });
        const second = await claimed(messageId, at(1));
        expect(second.recipientId).toBe(first.recipientId);

        expect((await model.settle({ ...first, ...REJECTED, now: at(2) })).recorded).toBe(false);
        expect(await recipientStatuses(messageId)).toEqual(['sending']);
        expect((await model.settle({ ...second, ...ACCEPTED, now: at(3) })).recorded).toBe(true);
    });

    it('records only one of two results that arrive together', async () => {
        const messageId = await held(1);
        const attempt = await claimed(messageId);
        type Settled = Awaited<ReturnType<typeof model.settle>>;

        const results = await overlapping<[Settled, Settled]>(messageId, () => [
            model.settle({ ...attempt, ...ACCEPTED, now: NOW }),
            model.settle({ ...attempt, ...REJECTED, now: NOW })
        ]);

        expect(results.map(({ recorded }) => recorded).sort()).toEqual([false, true]);
        const accepted = results[0].recorded;
        expect(await personOf(attempt.recipientId)).toMatchObject({
            status: accepted ? 'sent' : 'failed',
            providerMessageId: accepted ? '<id@brevo>' : null,
            failureKind: accepted ? null : 'rejected'
        });
        expect(await outcomeOf(attempt.attemptId)).toBe(accepted ? 'accepted' : 'rejected');
    });

    it('records a late result after the lease expired and another run took the send', async () => {
        const messageId = await held(2);
        const attempt = await claimed(messageId);
        await model.acquire({ owner: 'b', leaseMs: LEASE_MS, now: at(LEASE_MS) });

        const settled = await model.settle({ ...attempt, ...ACCEPTED, now: at(LEASE_MS + 1) });

        expect(settled).toEqual({ recorded: true, stopped: false });
        expect((await personOf(attempt.recipientId))?.status).toBe('sent');
    });
});

describe('settle: rate limit of the provider', () => {
    it('counts each attempt for the limit per minute, although nobody got the email', async () => {
        const messageId = await held(1);
        await run(messageId, times(DIRECT_EMAIL_GROUP_RATE_LIMIT, RATE_LIMITED));

        expect(await recipientStatuses(messageId)).toEqual(['pending']);
        expect(await claim(messageId, at(59_999))).toEqual({ status: 'rate_limited' });
        expect(await attemptsOf(messageId)).toHaveLength(50);
        expect((await claim(messageId, at(60_000))).status).toBe('claimed');
    });

    it('does not put anybody back in the queue of a stopped send', async () => {
        const messageId = await held(2);
        const attempt = await claimed(messageId);

        const [settled] = await overlapping<[{ readonly recorded: boolean }]>(
            messageId,
            () => [model.settle({ ...attempt, ...RATE_LIMITED, now: NOW })],
            (tx) => model.stop({ messageId, reason: 'manual', now: NOW, tx })
        );

        expect(settled.recorded).toBe(true);
        expect(await recipientStatuses(messageId)).toEqual(['not_sent', 'not_sent']);
    });

    it('nor of one that another run finished', async () => {
        const messageId = await held(1);
        const attempt = await claimed(messageId);
        expect(await model.finish({ messageId, owner: 'a', now: NOW })).toBe(true);

        await model.settle({ ...attempt, ...RATE_LIMITED, now: at(1) });

        expect(await recipientStatuses(messageId)).toEqual(['not_sent']);
    });
});

describe('settle: after a stop', () => {
    it('records the result of who was on their way, without changing the stop', async () => {
        const messageId = await held(3);
        const attempts = [await claimed(messageId), await claimed(messageId, at(1))] as const;
        await model.stop({ messageId, reason: 'manual', now: at(2) });

        expect(await model.settle({ ...attempts[0], ...ACCEPTED, now: at(3) })).toEqual({
            recorded: true,
            stopped: false
        });
        await model.settle({ ...attempts[1], ...REJECTED, now: at(3) });

        expect((await recipientStatuses(messageId)).sort()).toEqual(['failed', 'not_sent', 'sent']);
        expect(await messageOf(messageId)).toMatchObject({
            groupStatus: 'stopped',
            stopReason: 'manual',
            finishedAt: at(2)
        });
    });
});

describe('the brake', () => {
    it('stops the send with the tenth error in a row, in the same transaction', async () => {
        const messageId = await held(12);
        const errors = Array.from({ length: 10 }, (_, i) =>
            i % 2 === 0 ? REJECTED : ({ outcome: 'uncertain' } as const)
        );

        const settled = await run(messageId, errors);

        expect(settled.map((result) => result?.stopped)).toEqual([...times(9, false), true]);
        expect(await messageOf(messageId)).toMatchObject({
            groupStatus: 'stopped',
            stopReason: 'provider_errors',
            finishedAt: at(9),
            lockedBy: null
        });
        expect((await recipientStatuses(messageId)).sort()).toEqual([
            ...times(5, 'failed'),
            ...times(2, 'not_sent'),
            ...times(5, 'sending')
        ]);
        expect(await claim(messageId, at(10))).toEqual({ status: 'lost' });
    });

    it('does not keep the tenth result if the send could not be stopped', async () => {
        const messageId = await held(11);
        await run(messageId, times(9, REJECTED));
        const attempt = await claimed(messageId, at(9));
        const stop = vi.spyOn(model, 'stop').mockRejectedValueOnce(new Error('connection lost'));

        await expect(model.settle({ ...attempt, ...REJECTED, now: at(9) })).rejects.toThrow();
        stop.mockRestore();

        expect((await messageOf(messageId))?.groupStatus).toBe('sending');
        expect((await personOf(attempt.recipientId))?.status).toBe('sending');
        expect(await outcomeOf(attempt.attemptId)).toBeNull();
    });

    it('stops the next run, without taking anybody, if the process died in the tenth', async () => {
        const messageId = await held(12);
        await run(messageId, [...times(9, REJECTED), null]);
        const later = at(LEASE_MS);
        await model.acquire({ owner: 'b', leaseMs: LEASE_MS, now: later });

        expect(await model.claimNext({ messageId, owner: 'b', now: later })).toEqual({
            status: 'stopped'
        });

        expect(await attemptsOf(messageId)).toHaveLength(10);
        expect(await messageOf(messageId)).toMatchObject({
            groupStatus: 'stopped',
            stopReason: 'provider_errors'
        });
        expect((await recipientStatuses(messageId)).sort()).toEqual([
            ...times(9, 'failed'),
            ...times(2, 'not_sent'),
            'sending'
        ]);
    });

    it('lets only the run that holds the send stop it from claimNext', async () => {
        const messageId = await held(11);
        await run(messageId, [...times(9, REJECTED), null]);

        expect(await model.claimNext({ messageId, owner: 'b', now: at(10) })).toEqual({
            status: 'lost'
        });
        expect((await messageOf(messageId))?.groupStatus).toBe('sending');
    });

    it('starts counting again after an accepted email', async () => {
        const messageId = await held(20);
        const settled = await run(messageId, [
            ...times(9, REJECTED),
            ACCEPTED,
            ...times(9, REJECTED)
        ]);
        expect(settled.some((result) => result?.stopped)).toBe(false);
        expect((await messageOf(messageId))?.groupStatus).toBe('sending');

        expect((await run(messageId, [REJECTED], 19))[0]?.stopped).toBe(true);
    });

    it('neither counts nor forgives who was skipped or had to wait', async () => {
        const messageId = await held(20);
        const settled = await run(messageId, [
            ...times(9, REJECTED),
            RATE_LIMITED,
            { outcome: 'skipped', reason: 'opted_out' },
            { outcome: 'skipped', reason: 'not_allowed' }
        ]);
        expect(settled.some((result) => result?.stopped)).toBe(false);

        expect((await run(messageId, [REJECTED], 12))[0]?.stopped).toBe(true);
    });

    it.each([
        ['outside', 0, 'stopped'],
        ['inside', 10, 'claimed']
    ])('orders attempts of the same instant by id: an accepted one %s the last ten', async (_case, acceptedIndex, status) => {
        const messageId = await held(12);
        const { recipientId } = await claimed(messageId);
        await db.delete(directEmailGroupAttempts);
        await db.insert(directEmailGroupAttempts).values(
            Array.from({ length: 11 }, (_, i) => ({
                id: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`,
                messageId,
                recipientId,
                attemptedAt: NOW,
                outcome: i === acceptedIndex ? ('accepted' as const) : ('rejected' as const)
            }))
        );

        expect((await claim(messageId, at(1))).status).toBe(status);
    });

    it('does not count the errors of another send', async () => {
        const first = await held(9);
        await run(first, times(9, REJECTED));
        await model.finish({ messageId: first, owner: 'a', now: at(9) });

        const second = await held(2);
        expect((await run(second, [REJECTED], 10))[0]?.stopped).toBe(false);
    });

    it('stops once when the ninth and the tenth error arrive together', async () => {
        const messageId = await held(12);
        await run(messageId, times(8, REJECTED));
        const ninth = await claimed(messageId, at(10));
        const tenth = await claimed(messageId, at(11));
        type Settled = Awaited<ReturnType<typeof model.settle>>;

        const results = await overlapping<[Settled, Settled]>(messageId, () => [
            model.settle({ ...ninth, ...REJECTED, now: at(12) }),
            model.settle({ ...tenth, ...REJECTED, now: at(12) })
        ]);

        expect(results.map(({ recorded }) => recorded)).toEqual([true, true]);
        expect(results.filter(({ stopped }) => stopped)).toHaveLength(1);
        expect((await messageOf(messageId))?.stopReason).toBe('provider_errors');
    });
});
