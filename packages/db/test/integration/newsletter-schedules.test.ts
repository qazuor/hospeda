import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
    newsletterCampaigns,
    newsletterScheduleBodies,
    newsletterScheduleRunItems,
    newsletterScheduleRuns,
    newsletterSchedules,
    newsletterScheduleVersions,
    users
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers';

it('links the segment uniqueness migration from the triggers manifest', () => {
    const manifest = new URL('../../docs/triggers-manifest.md', import.meta.url);
    const link = readFileSync(manifest, 'utf8').match(
        /\(([^)]+_hos2940_newsletter_segments\.sql)\)/
    )?.[1];

    expect(link).toBeDefined();
    expect(readFileSync(new URL(link ?? '', manifest), 'utf8')).toContain(
        'newsletter_campaigns_run_locale_segment_uniq'
    );
});

it('keeps legacy campaign uniqueness when extras run before the replacement exists', async () => {
    const extra = readFileSync(
        new URL(
            '../../src/migrations/extras/064-hos2637-newsletter-schedules.constraints.sql',
            import.meta.url
        ),
        'utf8'
    );
    await withTestTransaction(async (tx) => {
        await tx.execute(sql`DROP INDEX newsletter_campaigns_run_locale_segment_uniq`);
        await tx.execute(sql`CREATE UNIQUE INDEX newsletter_campaigns_run_locale_uniq
            ON newsletter_campaigns (run_id, locale_filter) WHERE run_id IS NOT NULL`);

        await tx.execute(sql.raw(extra));

        const result = await tx.execute(
            sql`SELECT to_regclass('newsletter_campaigns_run_locale_uniq')::text AS legacy`
        );
        expect(result.rows).toEqual([{ legacy: 'newsletter_campaigns_run_locale_uniq' }]);
    });
});

const bodyJson = { type: 'doc', content: [] } as const;
const slotAt = new Date('2027-01-04T12:00:00Z');

async function createFixture({ tx }: { readonly tx: DrizzleClient }) {
    const user = testData.user();
    await tx.insert(users).values(user);
    const scheduleId = randomUUID();
    const versionId = randomUUID();
    const runId = randomUUID();
    const schedule = {
        id: scheduleId,
        name: 'Weekly newsletter',
        frequency: 'weekly',
        weekday: 1,
        timeOfDayMinutes: 540,
        createdBy: user.id
    } as const;
    const version = {
        id: versionId,
        scheduleId,
        versionNumber: 1,
        sendMode: 'auto',
        contentType: 'offers',
        enabledLocales: ['es'],
        catchUpWindowHours: 12,
        createdBy: user.id
    } as const;
    const run = {
        id: runId,
        scheduleId,
        versionId,
        slotAt,
        status: 'claimed',
        claimToken: randomUUID()
    } as const;
    await tx.insert(newsletterSchedules).values(schedule);
    await tx
        .insert(newsletterScheduleVersions)
        .values({ ...version, enabledLocales: [...version.enabledLocales] });
    await tx
        .update(newsletterSchedules)
        .set({ currentVersionId: versionId })
        .where(eq(newsletterSchedules.id, scheduleId));
    await tx.insert(newsletterScheduleRuns).values(run);
    const campaign = {
        title: 'Edition',
        subject: 'Summary',
        bodyJson,
        createdBy: user.id,
        localeFilter: 'es',
        scheduleId,
        runId,
        contentType: 'offers'
    } as const;
    return { schedule, version, run, campaign };
}

afterAll(closeTestPool);

describe('recurring newsletter persistence', () => {
    it.each([
        [{ timeOfDayMinutes: -1 }, 'newsletter_schedules_time_of_day_check'],
        [{ timeOfDayMinutes: 1440 }, 'newsletter_schedules_time_of_day_check'],
        [{ weekday: null }, 'newsletter_schedules_weekday_check'],
        [{ weekday: 8 }, 'newsletter_schedules_weekday_check'],
        [{ frequency: 'daily' as const }, 'newsletter_schedules_weekday_check'],
        [{ dayOfMonth: 1 }, 'newsletter_schedules_day_of_month_check'],
        [
            { frequency: 'monthly' as const, weekday: null },
            'newsletter_schedules_day_of_month_check'
        ],
        [
            { frequency: 'monthly' as const, weekday: null, dayOfMonth: 29 },
            'newsletter_schedules_day_of_month_check'
        ],
        [{ maxEditions: 0 }, 'newsletter_schedules_max_editions_check']
    ] as const)('rejects invalid recurrence/limits %j', async (override, constraint) => {
        await withTestTransaction(async (tx) => {
            const { schedule } = await createFixture({ tx });

            await expect(
                tx
                    .insert(newsletterSchedules)
                    .values({ ...schedule, id: randomUUID(), ...override })
            ).rejects.toMatchObject({ cause: { code: '23514', constraint } });
        });
    });

    it.each([
        [{ catchUpWindowHours: 0 }, 'newsletter_schedule_versions_catch_up_check'],
        [{ catchUpWindowHours: 169 }, 'newsletter_schedule_versions_catch_up_check'],
        [{ enabledLocales: [] }, 'newsletter_schedule_versions_locales_check'],
        [{ enabledLocales: ['es', 'fr'] }, 'newsletter_schedule_versions_locales_check'],
        [{ enabledLocales: ['es', 'pt', 'es'] }, 'newsletter_schedule_versions_locales_check'],
        [{ segmentBy: 'locale' }, 'newsletter_schedule_versions_segment_by_check']
    ] as const)('rejects invalid version settings %j', async (override, constraint) => {
        await withTestTransaction(async (tx) => {
            const { version } = await createFixture({ tx });

            await expect(
                tx.insert(newsletterScheduleVersions).values({
                    ...version,
                    ...override,
                    enabledLocales: [
                        ...('enabledLocales' in override
                            ? override.enabledLocales
                            : version.enabledLocales)
                    ],
                    id: randomUUID(),
                    versionNumber: 2
                })
            ).rejects.toMatchObject({ cause: { code: '23514', constraint } });
        });
    });

    it('persists all distinct enabled locales in their input order', async () => {
        await withTestTransaction(async (tx) => {
            const { version } = await createFixture({ tx });
            const enabledLocales = ['pt', 'es', 'en'];

            const [stored] = await tx
                .insert(newsletterScheduleVersions)
                .values({ ...version, id: randomUUID(), versionNumber: 2, enabledLocales })
                .returning({ enabledLocales: newsletterScheduleVersions.enabledLocales });

            expect(stored?.enabledLocales).toEqual(enabledLocales);
        });
    });

    it('rejects unsupported body locales', async () => {
        await withTestTransaction(async (tx) => {
            const { version } = await createFixture({ tx });

            await expect(
                tx.insert(newsletterScheduleBodies).values({
                    versionId: version.id,
                    locale: 'fr',
                    subject: 'Summary',
                    publicName: 'Weekly',
                    bodyJson: { type: 'doc', content: [] }
                })
            ).rejects.toMatchObject({
                cause: { code: '23514', constraint: 'newsletter_schedule_bodies_locale_check' }
            });
        });
    });

    it('enforces one claim per schedule/slot and initially leaves the schedule paused', async () => {
        await withTestTransaction(async (tx) => {
            const { schedule, run } = await createFixture({ tx });
            const [stored] = await tx
                .select()
                .from(newsletterSchedules)
                .where(eq(newsletterSchedules.id, schedule.id));

            expect(stored).toMatchObject({
                state: 'paused',
                nextSlotAt: null,
                currentVersionId: run.versionId
            });
            await expect(
                tx
                    .insert(newsletterScheduleRuns)
                    .values({ ...run, id: randomUUID(), claimToken: randomUUID() })
            ).rejects.toMatchObject({
                cause: { code: '23505', constraint: 'newsletter_schedule_runs_slot_uniq' }
            });
        });
    });

    it('enforces one history item per run, block and polymorphic entity', async () => {
        await withTestTransaction(async (tx) => {
            const { run } = await createFixture({ tx });
            const item = {
                runId: run.id,
                blockKey: 'k-aaaa1111',
                entityType: 'ACCOMMODATION',
                entityId: randomUUID(),
                position: 0,
                isRepeat: false
            } as const;
            await tx.insert(newsletterScheduleRunItems).values(item);
            await tx.insert(newsletterScheduleRunItems).values({ ...item, blockKey: 'k-bbbb2222' });

            await expect(tx.insert(newsletterScheduleRunItems).values(item)).rejects.toMatchObject({
                cause: { code: '23505', constraint: 'newsletter_schedule_run_items_entity_uniq' }
            });
        });
    });

    it.each([
        { scheduleId: null },
        { contentType: null }
    ])('requires provenance for run campaigns: %j', async (override) => {
        await withTestTransaction(async (tx) => {
            const { campaign } = await createFixture({ tx });

            await expect(
                tx.insert(newsletterCampaigns).values({ ...campaign, ...override })
            ).rejects.toMatchObject({
                cause: { code: '23514', constraint: 'newsletter_campaigns_run_fields_check' }
            });
        });
    });

    it.each([
        'all',
        undefined
    ] as const)('rejects a run campaign with locale %s', async (localeFilter) => {
        await withTestTransaction(async (tx) => {
            const { campaign } = await createFixture({ tx });
            const { localeFilter: _localeFilter, ...provenance } = campaign;
            const candidate =
                localeFilter === undefined ? provenance : { ...provenance, localeFilter };

            await expect(tx.insert(newsletterCampaigns).values(candidate)).rejects.toMatchObject({
                cause: { code: '23514', constraint: 'newsletter_campaigns_run_fields_check' }
            });
        });
    });

    it('rejects a current version owned by another schedule', async () => {
        await withTestTransaction(async (tx) => {
            const { schedule } = await createFixture({ tx });
            const { version } = await createFixture({ tx });

            await expect(
                tx
                    .update(newsletterSchedules)
                    .set({ currentVersionId: version.id })
                    .where(eq(newsletterSchedules.id, schedule.id))
            ).rejects.toMatchObject({
                cause: {
                    code: '23503',
                    constraint: 'newsletter_schedules_current_version_owner_fk'
                }
            });
        });
    });

    it('rejects a run using a version owned by another schedule', async () => {
        await withTestTransaction(async (tx) => {
            const { run } = await createFixture({ tx });
            const { version } = await createFixture({ tx });

            await expect(
                tx.insert(newsletterScheduleRuns).values({
                    ...run,
                    id: randomUUID(),
                    slotAt: new Date('2027-01-11T12:00:00Z'),
                    versionId: version.id
                })
            ).rejects.toMatchObject({
                cause: { code: '23503', constraint: 'newsletter_schedule_runs_version_owner_fk' }
            });
        });
    });

    it('rejects a campaign linked to a run owned by another schedule', async () => {
        await withTestTransaction(async (tx) => {
            const { campaign } = await createFixture({ tx });
            const { run } = await createFixture({ tx });

            await expect(
                tx.insert(newsletterCampaigns).values({ ...campaign, runId: run.id })
            ).rejects.toMatchObject({
                cause: { code: '23503', constraint: 'newsletter_campaigns_run_owner_fk' }
            });
        });
    });

    it('allows manual duplicates and distinct run locales and segments, but rejects a duplicate segment', async () => {
        await withTestTransaction(async (tx) => {
            const { campaign } = await createFixture({ tx });
            const manual = {
                ...campaign,
                localeFilter: 'all',
                scheduleId: null,
                runId: null,
                contentType: null
            } as const;
            const manualRows = await tx
                .insert(newsletterCampaigns)
                .values([manual, manual])
                .returning();
            await tx
                .insert(newsletterCampaigns)
                .values([
                    campaign,
                    { ...campaign, segmentKey: '1'.repeat(64) },
                    { ...campaign, localeFilter: 'en' },
                    { ...campaign, localeFilter: 'pt' }
                ]);

            expect(manualRows).toHaveLength(2);
            await expect(
                tx.insert(newsletterCampaigns).values({ ...campaign, segmentKey: '1'.repeat(64) })
            ).rejects.toMatchObject({
                cause: { code: '23505', constraint: 'newsletter_campaigns_run_locale_segment_uniq' }
            });
        });
    });
});
