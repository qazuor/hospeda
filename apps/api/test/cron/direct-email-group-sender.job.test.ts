/**
 * HOS-3827 (AC-F7b-16.5, 16.6): the wiring of the group sender cron. The limit of 50 per minute
 * with a scheduled and a manual run is proved against PostgreSQL in
 * `test/integration/cron/direct-email-group-sender.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DirectEmailGroupRunResult } from '@repo/service-core';
import {
    DIRECT_EMAIL_GROUP_EARLY_NOTICES_BUDGET_MS,
    DIRECT_EMAIL_GROUP_RUN_BUDGET_MS
} from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import {
    createDirectEmailGroupSenderJob,
    directEmailGroupSenderJob
} from '../../src/cron/jobs/direct-email-group-sender.job';
import { cronJobs } from '../../src/cron/registry';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest';
import type { CronJobContext } from '../../src/cron/types';

const NOTHING = { accepted: 0, rejected: 0, uncertain: 0, rate_limited: 0, skipped: 0 };

const context = (overrides: Partial<CronJobContext> = {}): CronJobContext => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    startedAt: new Date(),
    runId: 'run-test',
    correlationId: '00000000-0000-4000-8000-00000000c0de',
    dryRun: false,
    ...overrides
});

function build(run: Partial<DirectEmailGroupRunResult> = {}, waiting = 0) {
    const sender = {
        run: vi.fn(
            async (): Promise<DirectEmailGroupRunResult> => ({
                messageId: 'message-1',
                endedBy: 'done',
                results: NOTHING,
                ...run
            })
        )
    };
    const getSender = vi.fn((): typeof sender | null => sender);
    const countWaiting = vi.fn(async () => waiting);
    return {
        sender,
        getSender,
        countWaiting,
        job: createDirectEmailGroupSenderJob({ getSender, countWaiting })
    };
}

describe('registration', () => {
    it('runs every minute, with a Spanish name for the panel', () => {
        expect(cronJobs).toContain(directEmailGroupSenderJob);
        expect(directEmailGroupSenderJob).toMatchObject({
            name: 'direct-email-group-sender',
            schedule: '* * * * *',
            enabled: true
        });
        expect(
            CRON_SCHEDULES.find(({ name }) => name === directEmailGroupSenderJob.name)
        ).toMatchObject({
            schedule: '* * * * *',
            category: 'notifications',
            displayName: 'Envío de correos a un grupo'
        });
        expect(readFileSync(resolve(__dirname, '../../docs/cron-system.md'), 'utf8')).toContain(
            '| `direct-email-group-sender` |'
        );
    });

    it('has time for the slowest run, inside the minute', () => {
        const MAIL_CLIENT_TIMEOUT_MS = 10_000;
        const slowest =
            DIRECT_EMAIL_GROUP_RUN_BUDGET_MS +
            MAIL_CLIENT_TIMEOUT_MS +
            DIRECT_EMAIL_GROUP_EARLY_NOTICES_BUDGET_MS;
        expect(directEmailGroupSenderJob.timeoutMs).toBeGreaterThan(slowest);
        expect(directEmailGroupSenderJob.timeoutMs).toBeLessThan(60_000);
    });
});

describe('a run', () => {
    it('does nothing without an active send', async () => {
        const { job } = build({ messageId: null, endedBy: 'idle' });

        expect(await job.handler(context())).toMatchObject({
            success: true,
            processed: 0,
            errors: 0,
            details: { endedBy: 'idle', sent: 0, failed: 0, waiting: 0 }
        });
    });

    it('counts sent, failed and waiting for the history, and passes the signal', async () => {
        const { job, sender } = build(
            {
                endedBy: 'rate_limited',
                results: { accepted: 40, rejected: 3, uncertain: 2, rate_limited: 1, skipped: 4 }
            },
            120
        );
        const { signal } = new AbortController();

        const result = await job.handler(context({ signal }));

        expect(sender.run).toHaveBeenCalledWith({ signal });
        expect(result).toEqual({
            success: true,
            message:
                'Ended by rate_limited: sent 40, failed 3, unconfirmed 2, skipped 4, waiting 120',
            // Who was asked to wait goes back to the queue: not processed.
            processed: 49,
            errors: 5,
            durationMs: expect.any(Number),
            details: {
                messageId: 'message-1',
                endedBy: 'rate_limited',
                sent: 40,
                failed: 3,
                unconfirmed: 2,
                skipped: 4,
                rateLimited: 1,
                waiting: 120
            }
        });
    });

    it('is a failed run when the engine failed, without losing what it sent', async () => {
        const { job } = build({ endedBy: 'failed', results: { ...NOTHING, accepted: 7 } });
        expect(await job.handler(context())).toMatchObject({
            success: false,
            processed: 7,
            errors: 1,
            details: { endedBy: 'failed', sent: 7 }
        });
    });

    it('keeps what it sent when it cannot count who is waiting', async () => {
        const { job, countWaiting } = build({ results: { ...NOTHING, accepted: 7 } });
        countWaiting.mockRejectedValue(new Error('down'));
        expect(await job.handler(context())).toMatchObject({
            success: true,
            details: { sent: 7, waiting: null }
        });
    });

    it('leaves the send untouched without an email key', async () => {
        const { job, getSender, sender } = build({}, 12);
        getSender.mockReturnValue(null);
        const ctx = context();

        expect(await job.handler(ctx)).toMatchObject({
            success: true,
            processed: 0,
            details: { waiting: 12 }
        });
        expect(sender.run).not.toHaveBeenCalled();
        expect(ctx.logger.warn).toHaveBeenCalled();
    });

    it('fails without quoting the error, which can carry an address', async () => {
        const { job, sender } = build();
        sender.run.mockRejectedValue(new Error('params: laura@example.com'));
        const ctx = context();

        const result = await job.handler(ctx);

        expect(result).toMatchObject({ success: false, errors: 1 });
        expect(JSON.stringify([result, vi.mocked(ctx.logger.error).mock.calls])).not.toContain(
            'laura@'
        );
    });
});

describe('dry run', () => {
    it('says how many are waiting and does not even build the engine', async () => {
        const { job, getSender, sender } = build({}, 12);

        expect(await job.handler(context({ dryRun: true }))).toMatchObject({
            success: true,
            processed: 0,
            details: { dryRun: true, waiting: 12 }
        });
        expect(getSender).not.toHaveBeenCalled();
        expect(sender.run).not.toHaveBeenCalled();
    });

    it('is a failed run when it cannot count', async () => {
        const { job, countWaiting } = build();
        countWaiting.mockRejectedValue(new Error('down'));
        expect(await job.handler(context({ dryRun: true }))).toMatchObject({ success: false });
    });
});
