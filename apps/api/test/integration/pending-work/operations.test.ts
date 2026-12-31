import { conversations, cronRuns, getDb, inArray } from '@repo/db';
import { CronJobAdminSchema, isFailedCronRun, PermissionEnum as P } from '@repo/schemas';
import { expect, it } from 'vitest';
import { cronJobs } from '../../../src/cron/registry';
import { seedPublicAccommodation } from '../helpers/seed-public-accommodation';
import { setupPendingQueueApi } from './queue-test-helpers';

const api = setupPendingQueueApi([P.CONVERSATION_VIEW_ALL, P.SYSTEM_MAINTENANCE_MODE]);
const oldest = new Date('1900-01-01T03:00:00Z');

it('matches the unanswered conversation list and ages from the oldest guest message or creation', async () => {
    const path = 'conversations?conversationStatus=PENDING_OWNER';
    const baseline = await api.total(path);
    const db = getDb();
    const { id: accommodationId } = await seedPublicAccommodation();
    const rows = await db
        .insert(conversations)
        .values([
            {
                accommodationId,
                anonymousEmail: `${crypto.randomUUID()}@example.test`,
                status: 'PENDING_OWNER',
                lastGuestMessageAt: oldest,
                lastActivityAt: new Date(),
                createdAt: new Date(oldest.getTime() - 1000)
            },
            {
                accommodationId,
                anonymousEmail: `${crypto.randomUUID()}@example.test`,
                status: 'PENDING_OWNER',
                createdAt: new Date(oldest.getTime() + 1000)
            },
            {
                accommodationId,
                anonymousEmail: `${crypto.randomUUID()}@example.test`,
                status: 'PENDING_OWNER',
                deletedAt: new Date(),
                createdAt: new Date(oldest.getTime() - 1000)
            },
            {
                accommodationId,
                anonymousEmail: `${crypto.randomUUID()}@example.test`,
                status: 'PENDING_GUEST',
                createdAt: new Date(oldest.getTime() - 1000)
            }
        ])
        .returning();
    const own = inArray(
        conversations.id,
        rows.map(({ id }) => id)
    );
    try {
        const total = await api.total(path);
        expect(total - baseline).toBe(2);
        expect(await api.read()).toContainEqual({
            key: 'conversations',
            status: 'ok',
            count: total,
            oldestAt: oldest.toISOString()
        });
        expect(await db.select().from(conversations).where(own)).toEqual(
            expect.arrayContaining(rows)
        );
    } finally {
        await db.delete(conversations).where(own);
    }
});

it('matches filtered registered jobs, excluding retired jobs and superseded failures', async () => {
    const db = getDb();
    const [job, noSuccess, recovered] = cronJobs.map(({ name }) => name);
    if (!job || !noSuccess || !recovered) throw new Error('Missing registered jobs');
    const run = (jobName: string, status: string, delta: number) => ({
        jobName,
        status,
        startedAt: new Date(oldest.getTime() + delta),
        finishedAt: new Date(oldest.getTime() + delta + 1),
        durationMs: 1,
        executionMode: 'scheduled'
    });
    const rows = await db
        .insert(cronRuns)
        .values([
            run(job, 'failed', 0),
            run(job, 'success', 1000),
            run(job, 'partial', 2000),
            run(noSuccess, 'timeout', 3000),
            run(recovered, 'failed', 0),
            run(recovered, 'success', 2000),
            run(`retired-${crypto.randomUUID()}`, 'failed', 0)
        ])
        .returning();
    const own = inArray(
        cronRuns.id,
        rows.map(({ id }) => id)
    );
    try {
        const result = (await api.get('cron')) as { jobs: unknown[] };
        const failures = CronJobAdminSchema.array()
            .parse(result.jobs)
            .filter(({ lastRun }) => isFailedCronRun(lastRun?.status));
        expect(failures.map(({ name }) => name)).toEqual(expect.arrayContaining([job, noSuccess]));
        expect(failures.map(({ name }) => name)).not.toContain(recovered);
        expect(await api.read()).toContainEqual({
            key: 'failedJobs',
            status: 'ok',
            count: failures.length,
            oldestAt: new Date(oldest.getTime() + 1000).toISOString()
        });
        expect(await db.select().from(cronRuns).where(own)).toEqual(expect.arrayContaining(rows));
    } finally {
        await db.delete(cronRuns).where(own);
    }
});

it('omits each queue without its permission', async () => {
    expect((await api.read([P.CONVERSATION_VIEW_OWN])).map(({ key }) => key)).not.toEqual(
        expect.arrayContaining(['conversations'])
    );
    expect((await api.read([])).map(({ key }) => key)).not.toContain('failedJobs');
});
