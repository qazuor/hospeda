import { eq, newsletterScheduleRuns, newsletterScheduleVersions, sql } from '@repo/db';
import {
    CreateNewsletterScheduleVersionSchema,
    NewsletterScheduleRunStatusEnum
} from '@repo/schemas';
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
    it('rejects a pinned simulation after another admin saves a new version', async () => {
        const service = makeService();
        const { schedule, version } = await scheduleFixture({ creatorId });
        const target = { scheduleId: schedule.id };
        const detail = (await service.getVersion(actor, { ...target, versionId: version.id })).data;
        const preview = (await service.simulate(actor, target)).data;
        if (!detail || !preview) throw new Error('Missing preview fixtures');

        const saved = await service.createVersion(actor, {
            ...target,
            expectedVersionId: version.id,
            version: CreateNewsletterScheduleVersionSchema.parse({
                sendMode: detail.version.sendMode,
                contentType: detail.version.contentType,
                softCapPolicy: detail.version.softCapPolicy,
                enabledLocales: detail.version.enabledLocales,
                blocks: detail.version.blocks,
                bodies: detail.bodies.map(({ locale, publicName, bodyJson }) => ({
                    locale,
                    publicName,
                    bodyJson,
                    subject: 'New edition'
                }))
            })
        });
        expect(saved.error).toBeUndefined();
        const result = await service.testSendSimulation(actor, {
            ...target,
            locale: 'es',
            simulationId: preview.simulationId
        });

        expect(result.error?.reason).toBe('SCHEDULE_SIMULATION_STALE');
        expect(result.data).toBeUndefined();
    });

    it('allows only one concurrent write from the same base version', async () => {
        const service = makeService();
        const { schedule, version } = await scheduleFixture({ creatorId });
        const target = { scheduleId: schedule.id };
        const detail = (await service.getVersion(actor, { ...target, versionId: version.id })).data;
        if (!detail) throw new Error('Missing version fixture');
        const writes = ['First draft', 'Second draft'].map((subject) => ({
            ...target,
            expectedVersionId: version.id,
            version: CreateNewsletterScheduleVersionSchema.parse({
                sendMode: detail.version.sendMode,
                contentType: detail.version.contentType,
                softCapPolicy: detail.version.softCapPolicy,
                enabledLocales: detail.version.enabledLocales,
                blocks: detail.version.blocks,
                bodies: detail.bodies.map(({ locale, publicName, bodyJson }) => ({
                    locale,
                    publicName,
                    bodyJson,
                    subject
                }))
            })
        }));

        const outcomes = await Promise.all(
            writes.map((input) => service.createVersion(actor, input))
        );

        expect(outcomes.filter(({ data }) => data)).toHaveLength(1);
        expect(outcomes.find(({ error }) => error)?.error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'SCHEDULE_VERSION_CONFLICT'
        });
        expect(
            (await service.listVersions(actor, target)).data?.items.map(
                ({ versionNumber }) => versionNumber
            )
        ).toEqual([2, 1]);
    });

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
            items: [{ id: kind === 'runs' ? runId : version.id, versionNumber: 1 }]
        });
        expect((await readPage()).data).toMatchObject(
            kind === 'runs' ? { total: 0, items: [] } : { total: 2, items: [{ versionNumber: 2 }] }
        );
    });
}
