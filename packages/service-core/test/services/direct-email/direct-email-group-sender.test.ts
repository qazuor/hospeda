/**
 * HOS-3828 (AC-F7b-16.5, 16.7, 16.10): the engine of a group send, over a store in memory that
 * follows the rules of `DirectEmailGroupSendModel` and a fake mailer. The real model, two runs at
 * once included, is proved in `test/integration/services/direct-email-group-sender.test.ts`.
 */
import type { DirectEmailAudienceCandidate } from '@repo/db';
import { describe, expect, it, vi } from 'vitest';
import type {
    DirectEmailMailInput,
    DirectEmailMailOutcome
} from '../../../src/services/direct-email/direct-email.ports.js';
import {
    DIRECT_EMAIL_GROUP_LEASE_MS,
    DIRECT_EMAIL_GROUP_RUN_BUDGET_MS,
    DirectEmailGroupSender
} from '../../../src/services/direct-email/direct-email-group-sender.js';
import { createGroupSendStore, emailOf, MESSAGE_ID } from './direct-email-group-send.store.js';

const START = Date.parse('2026-12-31T12:00:00.000Z');
const BODY = { type: 'doc' as const, content: [{ type: 'text', text: 'Hola' }] };
const NOBODY_SENT = { accepted: 0, rejected: 0, uncertain: 0, rate_limited: 0, skipped: 0 };
const ACCEPTED: DirectEmailMailOutcome = { success: true, messageId: '<id@brevo>' };
const REJECTED: DirectEmailMailOutcome = { success: false, failure: 'rejected', error: 'no' };

const candidateOf = (userId: string): DirectEmailAudienceCandidate => ({
    userId,
    email: emailOf(Number(userId.slice(1))),
    deleted: false,
    banned: false,
    internal: false,
    verified: true,
    optedOut: false,
    bounced: false,
    // The attempt being made counts for the cooldown: the engine must not look at it.
    recentlyMailed: true
});

function build(input: {
    readonly people: number;
    readonly send?: (mail: DirectEmailMailInput) => Promise<DirectEmailMailOutcome>;
    readonly account?: Partial<DirectEmailAudienceCandidate> | null;
}) {
    const store = createGroupSendStore(input.people);
    const clock = { ms: START };
    const suppressed = new Set<string>();
    const mailer = { send: vi.fn(input.send ?? (async () => ACCEPTED)) };
    const audienceModel = {
        findCandidates: vi.fn(async ({ userIds }: { readonly userIds: readonly string[] }) =>
            input.account === null
                ? []
                : userIds.map((id) => ({ ...candidateOf(id), ...input.account }))
        )
    };
    const suppressionModel = {
        findSuppressedEmails: vi.fn(async (emails: readonly string[]) =>
            emails.filter((email) => suppressed.has(email))
        )
    };
    const messageModel = {
        findGroupContent: vi.fn(
            async (): Promise<unknown> => ({
                subject: 'Asunto',
                bodyJson: BODY,
                fromEmail: 'contacto@example.com',
                fromName: 'Laura de Hospeda',
                replyToEmail: 'laura@example.com'
            })
        )
    };
    const logger = { error: vi.fn() };
    const sender = new DirectEmailGroupSender(
        { logger: logger as never },
        {
            mailer,
            siteUrl: 'https://hospeda.test/',
            now: () => new Date(clock.ms),
            groupSendModel: store.model as never,
            messageModel: messageModel as never,
            suppressionModel: suppressionModel as never,
            audienceModel: audienceModel as never
        }
    );
    /** A minute later, when the lease of the previous run is over. */
    const nextRun = () => {
        clock.ms += 60_000;
        return sender.run();
    };
    const mailedTo = () => mailer.send.mock.calls.map(([mail]) => mail.to);
    return {
        ...{ store, clock, suppressed, mailer, audienceModel, suppressionModel, messageModel },
        ...{ logger, sender, nextRun, mailedTo }
    };
}

describe('a run', () => {
    it('writes to everybody, saves the id of Brevo and finishes the send', async () => {
        const { sender, store, mailer } = build({ people: 2 });

        const run = await sender.run();

        expect(run).toEqual({
            messageId: MESSAGE_ID,
            endedBy: 'done',
            results: { ...NOBODY_SENT, accepted: 2 }
        });
        expect(store.send.status).toBe('done');
        expect(store.rows.map(({ providerMessageId }) => providerMessageId)).toEqual([
            '<id@brevo>',
            '<id@brevo>'
        ]);
        expect(mailer.send.mock.calls[0]?.[0]).toEqual({
            to: emailOf(1),
            subject: 'Asunto',
            bodyJson: BODY,
            optOutUrl: 'https://hospeda.test/es/correos/baja/?token=secret-token-1',
            isTest: false,
            fromEmail: 'contacto@example.com',
            fromName: 'Laura de Hospeda',
            replyTo: 'laura@example.com'
        });
    });

    it('takes a person only after the result of the previous one is saved', async () => {
        const { sender, store } = build({
            people: 3,
            send: async () => {
                expect(store.attempts.filter(({ outcome }) => outcome === null)).toHaveLength(1);
                return ACCEPTED;
            }
        });

        expect((await sender.run()).results).toEqual({ ...NOBODY_SENT, accepted: 3 });
    });

    it('does nothing without an active send, or when another run holds it', async () => {
        const { sender, store, mailer } = build({ people: 1 });
        store.send.lockedUntil = START + 1;
        const idle = { messageId: null, endedBy: 'idle', results: NOBODY_SENT };

        expect(await sender.run()).toEqual(idle);
        store.send.status = 'done';
        store.send.lockedUntil = 0;
        expect(await sender.run()).toEqual(idle);
        expect(mailer.send).not.toHaveBeenCalled();
    });

    it('passes the real time to every step', async () => {
        const { sender, store, clock } = build({
            people: 2,
            send: async () => {
                clock.ms += 1_000;
                return ACCEPTED;
            }
        });

        await sender.run();

        const times = (fn: { mock: { calls: { now: Date }[][] } }) =>
            fn.mock.calls.map(([input]) => (input?.now.getTime() ?? 0) - START);
        expect(times(store.model.claimNext as never)).toEqual([0, 1_000, 2_000]);
        expect(times(store.model.settle as never)).toEqual([1_000, 2_000]);
        expect(times(store.model.finish as never)).toEqual([2_000]);
    });
});

describe('time', () => {
    it('holds the send longer than the run plus the slowest email, and less than a minute', () => {
        const MAIL_CLIENT_TIMEOUT_MS = 10_000;
        expect(DIRECT_EMAIL_GROUP_LEASE_MS).toBeGreaterThan(
            DIRECT_EMAIL_GROUP_RUN_BUDGET_MS + MAIL_CLIENT_TIMEOUT_MS
        );
        expect(DIRECT_EMAIL_GROUP_LEASE_MS).toBeLessThan(60_000);
    });

    it('takes nobody once the time is over, saves who was in flight, and the next run goes on', async () => {
        const { sender, store, clock, nextRun, mailedTo } = build({
            people: 3,
            send: async () => {
                clock.ms += DIRECT_EMAIL_GROUP_RUN_BUDGET_MS / 2;
                return ACCEPTED;
            }
        });

        expect((await sender.run()).endedBy).toBe('budget');
        expect(store.statuses()).toEqual(['sent', 'sent', 'pending']);
        expect(store.attempts).toHaveLength(2);

        expect((await nextRun()).endedBy).toBe('done');
        expect(mailedTo()).toEqual([1, 2, 3].map(emailOf));
    });

    it('ends when asked to, without cutting the email in flight', async () => {
        const controller = new AbortController();
        const { sender, store } = build({
            people: 2,
            send: async () => {
                controller.abort();
                return ACCEPTED;
            }
        });

        expect((await sender.run({ signal: controller.signal })).endedBy).toBe('aborted');
        expect(store.statuses()).toEqual(['sent', 'pending']);
        expect(store.attempts).toHaveLength(1);

        store.model.acquire.mockClear();
        expect((await sender.run({ signal: controller.signal })).endedBy).toBe('aborted');
        expect(store.model.acquire).not.toHaveBeenCalled();
    });
});

describe('nobody gets it twice', () => {
    it('does not write again to somebody Brevo accepted and we could not save', async () => {
        const { sender, store, nextRun, mailedTo } = build({ people: 3 });
        store.model.settle.mockRejectedValueOnce(new Error(`lost ${emailOf(1)}`));

        const run = await sender.run();

        // Nobody else is taken by the run that failed.
        expect(run).toEqual({ messageId: MESSAGE_ID, endedBy: 'failed', results: NOBODY_SENT });
        expect(mailedTo()).toEqual([emailOf(1)]);
        expect(store.statuses()).toEqual(['sending', 'pending', 'pending']);

        expect((await nextRun()).endedBy).toBe('done');
        expect(mailedTo()).toEqual([1, 2, 3].map(emailOf));
        expect(store.statuses()).toEqual(['sending', 'sent', 'sent']);
    });

    it('ends when the result was not recorded', async () => {
        const { sender, store, mailedTo } = build({ people: 2 });
        store.model.settle.mockResolvedValueOnce({ recorded: false, stopped: false });

        expect(await sender.run()).toMatchObject({ endedBy: 'failed', results: NOBODY_SENT });
        expect(mailedTo()).toEqual([emailOf(1)]);
    });

    it.each([
        ['says nobody knows', async () => ({ success: false, failure: 'uncertain' as const })],
        ['does not classify the failure', async () => ({ success: false })],
        [
            'throws',
            async () => {
                throw new Error('unexpected');
            }
        ]
    ])('leaves the person unconfirmed when the mailer %s', async (_case, send) => {
        const { sender, store, nextRun, mailer } = build({ people: 1, send });

        expect((await sender.run()).results).toEqual({ ...NOBODY_SENT, uncertain: 1 });
        expect(store.statuses()).toEqual(['sending']);
        await nextRun();
        expect(mailer.send).toHaveBeenCalledTimes(1);
    });
});

describe('when Brevo fails', () => {
    it('ends at a rate limit and the person goes back to waiting', async () => {
        const answers = [ACCEPTED, { success: false, failure: 'rate_limited' as const }];
        const { sender, store, nextRun, mailedTo } = build({
            people: 3,
            send: async () => answers.shift() ?? ACCEPTED
        });

        expect(await sender.run()).toMatchObject({
            endedBy: 'rate_limited',
            results: { ...NOBODY_SENT, accepted: 1, rate_limited: 1 }
        });
        expect(store.statuses()).toEqual(['sent', 'pending', 'pending']);

        expect((await nextRun()).endedBy).toBe('done');
        expect(mailedTo()).toEqual([1, 2, 2, 3].map(emailOf));
    });

    it('stops with 10 rejections shared by two runs', async () => {
        const { sender, store, clock, nextRun, mailer } = build({
            people: 12,
            send: async () => {
                clock.ms += DIRECT_EMAIL_GROUP_RUN_BUDGET_MS / 6;
                return REJECTED;
            }
        });

        expect(await sender.run()).toMatchObject({ endedBy: 'budget', results: { rejected: 6 } });
        expect(await nextRun()).toMatchObject({ endedBy: 'stopped', results: { rejected: 4 } });

        expect(mailer.send).toHaveBeenCalledTimes(10);
        expect(store.statuses()).toEqual([
            ...Array.from({ length: 10 }, () => 'failed'),
            'not_sent',
            'not_sent'
        ]);
        expect((await nextRun()).endedBy).toBe('idle');
    });

    it('does not stop when one in the middle was accepted', async () => {
        let sent = 0;
        const { sender } = build({
            people: 15,
            send: async () => {
                sent += 1;
                return sent === 8 ? ACCEPTED : REJECTED;
            }
        });

        expect(await sender.run()).toMatchObject({
            endedBy: 'done',
            results: { accepted: 1, rejected: 14 }
        });
    });

    it('stops with 10 without an answer, and leaves them unconfirmed', async () => {
        const { sender, store } = build({
            people: 11,
            send: async () => ({ success: false, failure: 'uncertain' })
        });

        expect(await sender.run()).toMatchObject({
            endedBy: 'stopped',
            results: { uncertain: 10 }
        });
        expect(store.statuses()).toEqual([
            ...Array.from({ length: 10 }, () => 'sending'),
            'not_sent'
        ]);
    });

    it.each([
        'stopped',
        'rate_limited',
        'lost'
    ])('ends when the database answers %s instead of a person', async (status) => {
        const { sender, store, mailer } = build({ people: 1 });
        store.model.claimNext.mockResolvedValueOnce({ status } as never);

        expect((await sender.run()).endedBy).toBe(status);
        expect(mailer.send).not.toHaveBeenCalled();
        expect(store.model.finish).not.toHaveBeenCalled();
    });

    it('does not say done when another run holds the send by the end', async () => {
        const { sender, store } = build({ people: 0 });
        store.model.finish.mockResolvedValueOnce(false);
        expect((await sender.run()).endedBy).toBe('lost');
    });
});

describe('who must not get it any more', () => {
    it('respects an opt-out that arrives while the send runs', async () => {
        const { sender, store, suppressed, mailedTo } = build({
            people: 3,
            send: async () => {
                suppressed.add(emailOf(2));
                return ACCEPTED;
            }
        });

        // A skipped person is not a sent one.
        expect((await sender.run()).results).toEqual({ ...NOBODY_SENT, accepted: 2, skipped: 1 });
        expect(mailedTo()).toEqual([emailOf(1), emailOf(3)]);
        expect(store.statuses()).toEqual(['sent', 'suppressed', 'sent']);
    });

    it.each([
        ['deleted', { deleted: true }, 'not_sent'],
        ['banned', { banned: true }, 'not_sent'],
        ['internal', { internal: true }, 'not_sent'],
        ['not verified', { verified: false }, 'not_sent'],
        ['bounced', { bounced: true }, 'not_sent'],
        ['using another address', { email: 'new@example.com' }, 'not_sent'],
        ['opted out with its new address', { email: 'new@x.com', optedOut: true }, 'suppressed'],
        ['gone', null, 'not_sent']
    ])('does not write to an account that is %s', async (_case, account, status) => {
        const { sender, store, mailer } = build({ people: 1, account });

        expect((await sender.run()).results).toEqual({ ...NOBODY_SENT, skipped: 1 });
        expect(mailer.send).not.toHaveBeenCalled();
        expect(store.statuses()).toEqual([status]);
    });

    it('does not write to a row without an account, and still tells the opt-out apart', async () => {
        const { sender, store, suppressed, mailer } = build({ people: 2 });
        for (const row of store.rows) row.userId = null;
        suppressed.add(emailOf(2));

        await sender.run();

        expect(mailer.send).not.toHaveBeenCalled();
        expect(store.statuses()).toEqual(['not_sent', 'suppressed']);
    });

    it('does not count as sent what the recipient allowlist dropped', async () => {
        const { sender, store } = build({
            people: 1,
            send: async () => ({ success: true, skipped: true })
        });

        expect((await sender.run()).results).toEqual({ ...NOBODY_SENT, skipped: 1 });
        expect(store.statuses()).toEqual(['not_sent']);
    });
});

describe('when something fails on our side', () => {
    it('neither loops nor calls it unconfirmed when the check before sending fails', async () => {
        const { sender, store, suppressionModel, mailer, nextRun } = build({ people: 12 });
        suppressionModel.findSuppressedEmails.mockRejectedValue(new Error('down'));

        // One person per run, so a short outage does not use up the brake.
        expect(await sender.run()).toMatchObject({ endedBy: 'failed', results: { rejected: 1 } });
        expect(store.statuses().filter((status) => status === 'failed')).toHaveLength(1);

        for (let run = 2; run < 10; run++) expect((await nextRun()).endedBy).toBe('failed');
        expect((await nextRun()).endedBy).toBe('stopped');
        expect(mailer.send).not.toHaveBeenCalled();
        expect(store.statuses()).not.toContain('sending');
    });

    it.each(['acquire', 'claimNext', 'finish'] as const)('ends when %s fails', async (step) => {
        const { sender, store, mailer } = build({ people: 0 });
        store.model[step].mockRejectedValueOnce(new Error('down'));

        expect((await sender.run()).endedBy).toBe('failed');
        expect(mailer.send).not.toHaveBeenCalled();
    });

    it('takes nobody when there is nothing to send', async () => {
        const { sender, store, messageModel } = build({ people: 1 });
        messageModel.findGroupContent.mockResolvedValueOnce(null);

        expect((await sender.run()).endedBy).toBe('failed');
        expect(store.model.claimNext).not.toHaveBeenCalled();
    });

    it('never logs an address, a name or a token', async () => {
        const quoted = `${emailOf(1)} Laura secret-token-1`;
        const { sender, store, suppressionModel, logger, nextRun } = build({
            people: 3,
            send: async () => {
                throw new Error(quoted);
            }
        });
        suppressionModel.findSuppressedEmails.mockRejectedValueOnce(new Error(quoted));

        await sender.run();
        store.model.settle.mockRejectedValueOnce(new Error(quoted));
        await nextRun();

        expect(logger.error).toHaveBeenCalledTimes(3);
        const logged = JSON.stringify(logger.error.mock.calls);
        expect(logged).not.toMatch(/@example|Laura|secret-token/);
        expect(logged).toContain('"step":"settle"');
    });
});
