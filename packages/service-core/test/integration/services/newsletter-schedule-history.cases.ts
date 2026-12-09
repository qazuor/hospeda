import { eq, newsletterScheduleRuns, newsletterScheduleVersions, sql } from '@repo/db';
import { NewsletterScheduleRunStatusEnum } from '@repo/schemas';
import { expect, it, vi } from 'vitest';
import type { NewsletterScheduleAdminService } from '../../../src/services/newsletter/schedule/newsletter-schedule-admin.service.js';
import type { Actor } from '../../../src/types/index.js';
import { getServiceTestDb } from './helpers.js';
import { scheduleFixture, slotAt } from './newsletter-schedule-run.fixtures.js';

/** Verify that a history read which overlaps a commit retains one snapshot. */
export function registerScheduleHistoryCases({
    creatorId,
    actor,
    makeService
}: {
    readonly creatorId: string;
    readonly actor: Actor;
    readonly makeService: () => NewsletterScheduleAdminService;
}) {
    it.each([
        'runs',
        'versions'
    ] as const)('reads the %s page and total from the live-parent snapshot', async (kind) => {
        const service = makeService();
        const { schedule, version } = await scheduleFixture({ creatorId });
        const target = { scheduleId: schedule.id, page: 1, pageSize: 1 };
        const db = getServiceTestDb();
        const runId = crypto.randomUUID();
        await db.insert(newsletterScheduleRuns).values({
            id: runId,
            scheduleId: schedule.id,
            versionId: version.id,
            slotAt,
            claimToken: crypto.randomUUID(),
            status: 'generated'
        });
        const readPage = () =>
            kind === 'runs'
                ? service.listRuns(actor, {
                      ...target,
                      status: NewsletterScheduleRunStatusEnum.GENERATED
                  })
                : service.listVersions(actor, target);
        const table = kind === 'runs' ? newsletterScheduleRuns : newsletterScheduleVersions;
        const tableName =
            kind === 'runs' ? 'newsletter_schedule_runs' : 'newsletter_schedule_versions';
        let reading: ReturnType<typeof readPage> | undefined;

        await db.transaction(async (tx) => {
            // The parent read establishes the snapshot before the history rows can be read.
            await tx.execute(sql`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
            reading = readPage();
            await vi.waitFor(async () => {
                const waiting = await tx.execute(sql`
                    SELECT pid FROM pg_locks WHERE relation = ${tableName}::regclass
                    AND mode = 'AccessShareLock' AND NOT granted
                `);
                expect(waiting.rows.length).toBeGreaterThan(0);
            });
            if (kind === 'runs') {
                await tx
                    .update(newsletterScheduleRuns)
                    .set({ status: 'sent' })
                    .where(eq(newsletterScheduleRuns.id, runId));
            } else {
                await tx
                    .insert(newsletterScheduleVersions)
                    .values({ ...version, id: crypto.randomUUID(), versionNumber: 2 });
            }
        });

        expect((await reading)?.data).toMatchObject({
            total: 1,
            items: [{ id: kind === 'runs' ? runId : version.id }]
        });
        expect((await readPage()).data).toMatchObject(
            kind === 'runs' ? { total: 0, items: [] } : { total: 2, items: [{ versionNumber: 2 }] }
        );
    });
}
