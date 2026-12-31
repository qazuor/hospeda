/**
 * HOS-3828 (AC-F7b-16.5, 16.7, 16.10): the engine of a group send with its real models against
 * PostgreSQL. Only Brevo is fake.
 */
import {
    DirectEmailGroupSendModel,
    directEmailMessages,
    directEmailSuppressions,
    eq,
    newsletterSubscribers,
    users
} from '@repo/db';
import { DirectEmailSuppressionReasonEnum, NewsletterSubscriberStatusEnum } from '@repo/schemas';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
    DirectEmailMailInput,
    DirectEmailMailOutcome
} from '../../../src/services/direct-email/direct-email.ports.js';
import { DirectEmailGroupSender } from '../../../src/services/direct-email/direct-email-group-sender.js';
import {
    attemptsOf,
    createGroupSend,
    messageOf,
    recipientsOf,
    statusesOf
} from './direct-email-group.fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';

const db = getServiceTestDb();
const START = Date.parse('2026-12-31T12:00:00.000Z');
const MINUTE = 60_000;

/** Only one group send can be active: each test starts without any. */
beforeEach(async () => {
    await db.delete(directEmailMessages);
});
afterAll(async () => {
    await db.delete(directEmailMessages);
    await closeServiceTestPool();
});

/** Every email Brevo was asked to send, over all the runs of a test. */
function fakeBrevo(
    answer: (mail: DirectEmailMailInput) => Promise<DirectEmailMailOutcome> = async (mail) => ({
        success: true,
        messageId: `<${mail.to}>`
    })
) {
    const send = vi.fn(answer);
    return { send, mailedTo: () => send.mock.calls.map(([mail]) => mail.to) };
}

/** One process: its own engine, with a clock that starts `after` ms later. */
function engine(input: {
    readonly brevo: ReturnType<typeof fakeBrevo>;
    readonly after?: number;
    readonly groupSendModel?: DirectEmailGroupSendModel;
}) {
    const began = Date.now();
    return new DirectEmailGroupSender(
        {},
        {
            mailer: input.brevo,
            siteUrl: 'https://hospeda.test',
            now: () => new Date(START + (input.after ?? 0) + Date.now() - began),
            groupSendModel: input.groupSendModel
        }
    );
}

/** A point two pieces of a test wait for. */
function gate() {
    let open: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => {
        open = resolve;
    });
    return { open, opened };
}

describe('group sender against PostgreSQL', () => {
    it('sends the frozen content to everybody and saves the id of Brevo', async () => {
        const { messageId, emails } = await createGroupSend(3);
        const brevo = fakeBrevo();

        const run = await engine({ brevo }).run();

        expect(run).toMatchObject({ messageId, endedBy: 'done', results: { accepted: 3 } });
        expect(brevo.mailedTo().sort()).toEqual(emails);
        expect(brevo.send.mock.calls[0]?.[0]).toMatchObject({
            subject: 'Asunto',
            bodyJson: { type: 'doc', content: [{ type: 'text', text: 'Hola' }] },
            fromEmail: 'from@example.test',
            fromName: 'Laura de Hospeda',
            replyTo: 'reply@example.test'
        });
        for (const row of await recipientsOf(messageId)) {
            expect(row).toMatchObject({ status: 'sent', providerMessageId: `<${row.email}>` });
        }
        expect(await messageOf(messageId)).toMatchObject({ groupStatus: 'done', lockedBy: null });
    });

    it('writes once to each person with two engines at once', async () => {
        const { messageId, emails } = await createGroupSend(12);
        const brevo = fakeBrevo();

        const runs = await Promise.all([engine({ brevo }).run(), engine({ brevo }).run()]);

        expect(runs.map(({ endedBy }) => endedBy).sort()).toEqual(['done', 'idle']);
        expect(brevo.mailedTo().sort()).toEqual(emails);
        expect(await attemptsOf(messageId)).toHaveLength(12);
    });

    it('writes once to each person when a second engine takes over a slow one', async () => {
        const { messageId, emails } = await createGroupSend(5);
        const inFlight = gate();
        const answered = gate();
        const slow = fakeBrevo(async (mail) => {
            inFlight.open();
            await answered.opened;
            return { success: true, messageId: `<slow-${mail.to}>` };
        });
        const quick = fakeBrevo();

        const first = engine({ brevo: slow }).run();
        await inFlight.opened;
        const second = await engine({ brevo: quick, after: MINUTE }).run();
        answered.open();

        expect(second).toMatchObject({ endedBy: 'done', results: { accepted: 4 } });
        // The late result is still true, and the first engine takes nobody else.
        expect(await first).toMatchObject({ endedBy: 'lost', results: { accepted: 1 } });
        expect([...slow.mailedTo(), ...quick.mailedTo()].sort()).toEqual(emails);
        expect(await statusesOf(messageId)).toEqual(Array.from({ length: 5 }, () => 'sent'));
    });

    it('has the person taken and committed before it calls Brevo', async () => {
        const { messageId } = await createGroupSend(1);
        const seen: unknown[] = [];
        const brevo = fakeBrevo(async () => {
            // Another connection: it sees only what is committed.
            seen.push(await statusesOf(messageId), (await attemptsOf(messageId))[0]?.outcome);
            return { success: true, messageId: '<id>' };
        });

        await engine({ brevo }).run();

        expect(seen).toEqual([['sending'], null]);
    });

    it('does not write again to somebody accepted right before the process died', async () => {
        const { messageId, emails } = await createGroupSend(3);
        const brevo = fakeBrevo();
        const dying = new DirectEmailGroupSendModel();
        vi.spyOn(dying, 'settle').mockRejectedValue(new Error('killed'));

        const died = await engine({ brevo, groupSendModel: dying }).run();
        const next = await engine({ brevo, after: MINUTE }).run();

        expect(died.endedBy).toBe('failed');
        expect(next).toMatchObject({ endedBy: 'done', results: { accepted: 2 } });
        expect(brevo.mailedTo().sort()).toEqual(emails);
        expect(await statusesOf(messageId)).toEqual(['sending', 'sent', 'sent']);
        expect((await attemptsOf(messageId))[0]?.outcome).toBeNull();
    });

    it('stops with 10 rejections in two runs', async () => {
        const { messageId } = await createGroupSend(12);
        const controller = new AbortController();
        const brevo = fakeBrevo(async () => {
            if (brevo.send.mock.calls.length === 6) controller.abort();
            return { success: false, failure: 'rejected' };
        });

        const first = await engine({ brevo }).run({ signal: controller.signal });
        const second = await engine({ brevo, after: MINUTE }).run();

        expect(first).toMatchObject({ endedBy: 'aborted', results: { rejected: 6 } });
        expect(second).toMatchObject({ endedBy: 'stopped', results: { rejected: 4 } });
        expect(brevo.send).toHaveBeenCalledTimes(10);
        expect(await messageOf(messageId)).toMatchObject({
            groupStatus: 'stopped',
            stopReason: 'provider_errors'
        });
        expect((await statusesOf(messageId)).slice(-2)).toEqual(['not_sent', 'not_sent']);
    });

    it('keeps the result of the email in flight when the send is stopped, and sends no more', async () => {
        const { messageId } = await createGroupSend(3);
        const brevo = fakeBrevo(async () => {
            await new DirectEmailGroupSendModel().stop({ messageId, reason: 'operator' });
            return { success: true, messageId: '<in-flight>' };
        });

        const run = await engine({ brevo }).run();

        expect(run).toMatchObject({ endedBy: 'lost', results: { accepted: 1 } });
        expect(brevo.send).toHaveBeenCalledTimes(1);
        expect(await statusesOf(messageId)).toEqual(['not_sent', 'not_sent', 'sent']);
        expect((await messageOf(messageId))?.groupStatus).toBe('stopped');
    });

    it('puts the person back after a rate limit of Brevo', async () => {
        const { messageId } = await createGroupSend(2);
        const brevo = fakeBrevo(async () => ({ success: false, failure: 'rate_limited' }));

        const run = await engine({ brevo }).run();

        expect(run).toMatchObject({ endedBy: 'rate_limited', results: { rate_limited: 1 } });
        expect(await statusesOf(messageId)).toEqual(['pending', 'pending']);
        expect((await engine({ brevo: fakeBrevo(), after: MINUTE }).run()).endedBy).toBe('done');
    });

    it('makes 50 attempts a minute at most', async () => {
        const { messageId } = await createGroupSend(51);
        const brevo = fakeBrevo();

        expect((await engine({ brevo }).run()).endedBy).toBe('rate_limited');
        expect(brevo.send).toHaveBeenCalledTimes(50);
        expect((await statusesOf(messageId)).filter((s) => s === 'pending')).toHaveLength(1);
    });

    it('respects who opted out or closed the account after the confirmation', async () => {
        const { messageId } = await createGroupSend(4);
        const [optedOut, closed, offNewsletter, plain] = await recipientsOf(messageId);
        if (!optedOut || !closed || !offNewsletter || !plain) throw new Error('No people');
        await db.insert(directEmailSuppressions).values({
            email: optedOut.email,
            reason: DirectEmailSuppressionReasonEnum.OPT_OUT
        });
        await db
            .update(users)
            .set({ deletedAt: new Date() })
            .where(eq(users.id, closed.userId as string));
        await db.insert(newsletterSubscribers).values({
            userId: offNewsletter.userId as string,
            email: offNewsletter.email,
            status: NewsletterSubscriberStatusEnum.UNSUBSCRIBED
        });
        const brevo = fakeBrevo();

        const run = await engine({ brevo }).run();

        expect(run).toMatchObject({ endedBy: 'done', results: { accepted: 2, skipped: 2 } });
        expect(brevo.mailedTo()).toEqual([offNewsletter.email, plain.email]);
        expect((await recipientsOf(messageId)).map(({ status }) => status)).toEqual([
            'suppressed',
            'not_sent',
            'sent',
            'sent'
        ]);
    });
});
