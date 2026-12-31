/**
 * HOS-3827 (AC-F7b-16.5, 16.6): the group sender cron through the real runner, scheduled and
 * manual, with the real engine, models and PostgreSQL. Only Brevo is fake.
 */
import { cronRuns, directEmailGroupAttempts, directEmailMessages, eq, getDb } from '@repo/db';
import { DirectEmailGroupSender } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDirectEmailGroupSenderJob } from '../../../src/cron/jobs/direct-email-group-sender.job';
import { runCronJob } from '../../../src/cron/run-cron-job';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    cleanGroupSends,
    createGroupSend,
    fakeBrevo,
    recipientsOf
} from '../direct-email-group.fixtures';

const JOB = 'direct-email-group-sender';

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
beforeEach(async () => {
    vi.restoreAllMocks();
    await cleanGroupSends();
    await getDb().delete(cronRuns).where(eq(cronRuns.jobName, JOB));
});
afterAll(async () => {
    await cleanGroupSends();
    await testDb.teardown();
});

/** The job over a fake Brevo, run like the scheduler does or like the panel does. */
function build(brevo = fakeBrevo()) {
    const job = createDirectEmailGroupSenderJob({
        getSender: () =>
            new DirectEmailGroupSender({}, { mailer: brevo, siteUrl: 'https://hospeda.test' })
    });
    const run = async (executionMode: 'scheduled' | 'manual', dryRun = false) => {
        const decision = await runCronJob({ job, executionMode, dryRun });
        if (!decision.started) throw new Error('Not started');
        return decision.completion;
    };
    return { brevo, run };
}

const history = () => getDb().select().from(cronRuns).where(eq(cronRuns.jobName, JOB));
const attempts = () => getDb().select().from(directEmailGroupAttempts);
const statusesOf = async (messageId: string) =>
    (await recipientsOf(messageId)).map(({ status }) => status);

describe('50 emails a minute', () => {
    it('is shared by a scheduled and a manual run of the same minute', async () => {
        const { brevo, run } = build();
        const first = await createGroupSend(30);
        expect(await run('scheduled')).toMatchObject({ details: { endedBy: 'done', sent: 30 } });
        const second = await createGroupSend(30);

        const manual = await run('manual');

        expect(manual).toMatchObject({
            success: true,
            processed: 20,
            details: { endedBy: 'rate_limited', sent: 20, failed: 0, waiting: 10 }
        });
        expect(brevo.send).toHaveBeenCalledTimes(50);
        expect(await attempts()).toHaveLength(50);
        expect(new Set(await statusesOf(first))).toEqual(new Set(['sent']));
        expect((await statusesOf(second)).filter((status) => status === 'pending')).toHaveLength(
            10
        );
    });

    it('holds with both at once, and nobody gets it twice', async () => {
        const { brevo, run } = build();
        await createGroupSend(60);

        const runs = await Promise.all([run('scheduled'), run('manual')]);

        expect(runs.map(({ details }) => details?.endedBy).sort()).toEqual([
            'idle',
            'rate_limited'
        ]);
        const mailed = brevo.send.mock.calls.map(([mail]) => mail.to);
        expect(mailed).toHaveLength(50);
        expect(new Set(mailed).size).toBe(50);
    });
});

describe('the history of the task', () => {
    it('keeps the counts and no address', async () => {
        const { run } = build();
        const messageId = await createGroupSend(2);

        await run('manual');

        const [row] = await history();
        expect(row).toMatchObject({
            status: 'success',
            executionMode: 'manual',
            processed: 2,
            details: { messageId, endedBy: 'done', sent: 2, failed: 0, waiting: 0 }
        });
        expect(JSON.stringify(row)).not.toContain('@example.test');
    });

    it('shows a run that failed on our side as failed', async () => {
        const { run } = build();
        vi.spyOn(DirectEmailGroupSender.prototype, 'run').mockResolvedValueOnce({
            messageId: null,
            endedBy: 'failed',
            results: { accepted: 0, rejected: 0, uncertain: 0, rate_limited: 0, skipped: 0 }
        });

        await run('manual');

        expect(await history()).toMatchObject([{ status: 'failed', errors: 1 }]);
    });
});

describe('dry run', () => {
    it('counts who waits, writes to nobody and does not take the send', async () => {
        const { brevo, run } = build();
        const messageId = await createGroupSend(3);
        const before = await getDb().select().from(directEmailMessages);

        expect(await run('manual', true)).toMatchObject({
            success: true,
            details: { dryRun: true, waiting: 3 }
        });

        expect(brevo.send).not.toHaveBeenCalled();
        expect(await statusesOf(messageId)).toEqual(['pending', 'pending', 'pending']);
        expect(await getDb().select().from(directEmailMessages)).toEqual(before);
        expect(await attempts()).toEqual([]);
        // The send is free: the next real run takes it.
        expect(await run('scheduled')).toMatchObject({ details: { sent: 3 } });
    });
});
