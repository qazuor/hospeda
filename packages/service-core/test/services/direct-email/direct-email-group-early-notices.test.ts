/**
 * HOS-3824 (AC-F7b-16.12): when a run of the group sender applies the notices that arrived before
 * the id of their email was saved, and that they never get in the way of sending. The query and
 * the race with the webhook are proved against PostgreSQL in `packages/db` and `apps/api`.
 */
import type { EarlyDirectEmailNotice } from '@repo/db';
import { describe, expect, it, vi } from 'vitest';
import type { DirectEmailMailOutcome } from '../../../src/services/direct-email/direct-email.ports.js';
import {
    DIRECT_EMAIL_GROUP_EARLY_NOTICES_BUDGET_MS,
    DIRECT_EMAIL_GROUP_LEASE_MS,
    DIRECT_EMAIL_GROUP_RUN_BUDGET_MS,
    DirectEmailGroupSender
} from '../../../src/services/direct-email/direct-email-group-sender.js';
import { createGroupSendStore, emailOf } from './direct-email-group-send.store.js';

const START = Date.parse('2026-12-31T12:00:00.000Z');
const HOUR = 3_600_000;
const noticeOf = (n: number): EarlyDirectEmailNotice => ({
    providerMessageId: `<id-${n}@brevo>`,
    event: 'delivered',
    at: new Date(START - n)
});

function build(input: {
    readonly people: number;
    readonly send?: () => Promise<DirectEmailMailOutcome>;
}) {
    const store = createGroupSendStore(input.people);
    const clock = { ms: START };
    /** Notices stored and not applied yet, like the query returns them. */
    const stored: EarlyDirectEmailNotice[] = [];
    store.model.findEarlyNotices.mockImplementation(async () => [...stored]);
    const applyProviderEvent = vi.fn(async (notice: EarlyDirectEmailNotice) => {
        stored.splice(stored.indexOf(notice), 1);
        return { matched: true };
    });
    const mailer = {
        send: vi.fn(input.send ?? (async () => ({ success: true, messageId: '<id@brevo>' })))
    };
    const logger = { error: vi.fn() };
    const sender = new DirectEmailGroupSender(
        { logger: logger as never },
        {
            mailer,
            siteUrl: 'https://hospeda.test',
            now: () => new Date(clock.ms),
            groupSendModel: store.model as never,
            messageModel: { findGroupContent: async () => ({ subject: 'Asunto' }) } as never,
            suppressionModel: { findSuppressedEmails: async () => [] } as never,
            audienceModel: {
                findCandidates: async ({ userIds }: { readonly userIds: readonly string[] }) =>
                    userIds.map((id) => ({ verified: true, email: emailOf(Number(id.slice(1))) }))
            } as never,
            messageService: { applyProviderEvent }
        }
    );
    return { store, clock, stored, applyProviderEvent, mailer, logger, sender };
}

describe('early notices of a group send', () => {
    it('applies those of the last batch without an active send', async () => {
        const { sender, store, stored, applyProviderEvent } = build({ people: 0 });
        store.send.status = 'done';
        const notices = [noticeOf(2), noticeOf(1)];
        stored.push(...notices);

        expect((await sender.run()).endedBy).toBe('idle');

        expect(applyProviderEvent.mock.calls.map(([notice]) => notice)).toEqual(notices);
        expect(stored).toEqual([]);
    });

    it('looks one hour back', async () => {
        const { sender, store } = build({ people: 0 });
        await sender.run();
        expect(store.model.findEarlyNotices.mock.calls[0]?.[0].since).toEqual(
            new Date(START - HOUR)
        );
    });

    it('applies at the end those that arrived while the email was being saved', async () => {
        const { sender, stored, applyProviderEvent } = build({
            people: 1,
            send: async () => {
                stored.push(noticeOf(1));
                return { success: true, messageId: '<id-1@brevo>' };
            }
        });

        expect((await sender.run()).endedBy).toBe('done');
        expect(applyProviderEvent).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['budget', 3, async () => ({ success: true, messageId: '<id>' })],
        ['stopped', 11, async () => ({ success: false, failure: 'rejected' as const })],
        ['rate_limited', 2, async () => ({ success: false, failure: 'rate_limited' as const })],
        ['failed', 2, async () => ({ success: true, messageId: '<id>' })]
    ])('applies them also when the run ends by %s', async (endedBy, people, answer) => {
        const { sender, store, clock, stored, applyProviderEvent } = build({
            people,
            send: async () => {
                if (stored.length === 0) stored.push(noticeOf(1));
                if (endedBy === 'budget') clock.ms += DIRECT_EMAIL_GROUP_RUN_BUDGET_MS;
                return answer();
            }
        });
        if (endedBy === 'failed') store.model.settle.mockRejectedValueOnce(new Error('down'));

        expect((await sender.run()).endedBy).toBe(endedBy);
        expect(applyProviderEvent).toHaveBeenCalledTimes(1);
        // Applying them at the end takes nobody else.
        const lastClaim = store.model.claimNext.mock.invocationCallOrder.at(-1) ?? 0;
        expect(applyProviderEvent.mock.invocationCallOrder[0]).toBeGreaterThan(lastClaim);
    });

    it('sends all the same when they cannot be read, and does not throw', async () => {
        const { sender, store, mailer } = build({ people: 2 });
        store.model.findEarlyNotices.mockRejectedValue(new Error('down'));

        expect(await sender.run()).toMatchObject({ endedBy: 'done', results: { accepted: 2 } });
        expect(mailer.send).toHaveBeenCalledTimes(2);
    });

    it('goes on with the next notice when one fails, keeps it, and logs no address', async () => {
        const { sender, stored, applyProviderEvent, logger, mailer } = build({ people: 1 });
        const broken = noticeOf(1);
        stored.push(broken, noticeOf(2));
        const apply = applyProviderEvent.getMockImplementation();
        applyProviderEvent.mockImplementation(async (notice) => {
            if (notice === broken) throw new Error(`params: ${emailOf(1)}, secret-token-1`);
            return apply?.(notice) ?? { matched: false };
        });

        expect((await sender.run()).endedBy).toBe('done');

        expect(stored).toEqual([broken]);
        expect(mailer.send).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalled();
        expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/@example|secret-token/);
    });

    it('gives them little time, so people still get their email and the lease is enough', async () => {
        const { sender, clock, stored, applyProviderEvent, mailer } = build({ people: 1 });
        stored.push(...[1, 2, 3, 4, 5].map(noticeOf));
        applyProviderEvent.mockImplementation(async () => {
            clock.ms += DIRECT_EMAIL_GROUP_EARLY_NOTICES_BUDGET_MS / 2;
            return { matched: true };
        });

        expect((await sender.run()).endedBy).toBe('done');

        // Two before sending and two after it.
        expect(applyProviderEvent).toHaveBeenCalledTimes(4);
        expect(mailer.send).toHaveBeenCalledTimes(1);
        const MAIL_CLIENT_TIMEOUT_MS = 10_000;
        expect(
            DIRECT_EMAIL_GROUP_RUN_BUDGET_MS +
                MAIL_CLIENT_TIMEOUT_MS +
                DIRECT_EMAIL_GROUP_EARLY_NOTICES_BUDGET_MS
        ).toBeLessThan(DIRECT_EMAIL_GROUP_LEASE_MS);
    });

    it('counts their time in the budget and in the lease of the run', async () => {
        const { sender, store, clock } = build({ people: 1 });
        store.model.findEarlyNotices.mockImplementationOnce(async () => {
            clock.ms += DIRECT_EMAIL_GROUP_RUN_BUDGET_MS;
            return [];
        });

        expect((await sender.run()).endedBy).toBe('budget');
        expect(store.model.acquire.mock.calls[0]?.[0].now).toEqual(new Date(START));
        expect(store.attempts).toHaveLength(0);
    });

    it('leaves them for the next run when the caller asked to end', async () => {
        const { sender, stored, applyProviderEvent } = build({ people: 1 });
        stored.push(noticeOf(1));
        const controller = new AbortController();
        controller.abort();

        expect((await sender.run({ signal: controller.signal })).endedBy).toBe('aborted');
        expect(applyProviderEvent).not.toHaveBeenCalled();
        await sender.run();
        expect(stored).toEqual([]);
    });
});
