import {
    getDb,
    newsletterScheduleBodies,
    newsletterSchedules,
    newsletterScheduleVersions,
    SYSTEM_USER_ID,
    users,
    WHATS_NEW_SCHEDULE_ID
} from '@repo/db';
import { createSystemActor } from '@repo/service-core';
import { expect } from 'vitest';
import { up } from '../../../../../packages/seed/src/data-migrations/0212-hos-2940-whats-new-template';
import { buildMigrationContext } from '../../../../../packages/seed/src/data-migrations/context';
/** Verify the upgrade path in a rollback-only transaction, before baseline fixtures are inserted. */
export async function expectMigrationFirstSeed(): Promise<void> {
    const rollback = new Error('Rollback migration-first seed fixture');
    try {
        await getDb().transaction(async (tx) => {
            await assertSeed({ db: tx });
            throw rollback;
        });
    } catch (error) {
        if (error !== rollback) throw error;
    }
}

async function assertSeed({
    db
}: {
    readonly db: Parameters<typeof buildMigrationContext>[0]['db'];
}) {
    const actor = createSystemActor({ jobId: 'newsletter-seed-test', permissions: [] });
    await db.insert(users).values({
        id: SYSTEM_USER_ID,
        email: 'system@example.test',
        displayName: 'System',
        isSystemAccount: true
    });
    const read = async () => ({
        schedules: await db.select().from(newsletterSchedules),
        versions: await db.select().from(newsletterScheduleVersions),
        bodies: await db
            .select()
            .from(newsletterScheduleBodies)
            .orderBy(newsletterScheduleBodies.locale)
    });
    expect(await read()).toEqual({ schedules: [], versions: [], bodies: [] });
    const ctx = await buildMigrationContext({ db, actor });

    expect(await up(ctx)).toMatchObject({ summary: 'Seeded the paused What’s New template' });
    const created = await read();
    expect(created.schedules).toMatchObject([
        {
            id: WHATS_NEW_SCHEDULE_ID,
            createdBy: SYSTEM_USER_ID,
            state: 'paused',
            frequency: 'weekly',
            weekday: 4,
            timeOfDayMinutes: 600,
            currentVersionId: created.versions[0]?.id
        }
    ]);
    expect(created.versions).toMatchObject([
        {
            scheduleId: WHATS_NEW_SCHEDULE_ID,
            segmentBy: 'roles',
            sendMode: 'auto',
            softCapPolicy: 'ignore',
            contentType: 'productNews',
            enabledLocales: ['es', 'en', 'pt'],
            blocks: [
                {
                    blockKey: 'whats-new',
                    entityType: 'WHATS_NEW',
                    count: 1,
                    source: 'published_since_last_edition'
                }
            ]
        }
    ]);
    expect(created.bodies).toMatchObject([
        { locale: 'en', publicName: 'Hospeda updates', subject: 'What’s new at Hospeda' },
        {
            locale: 'es',
            publicName: 'Novedades de Hospeda',
            subject: 'Qué hay de nuevo en Hospeda'
        },
        { locale: 'pt', publicName: 'Novidades da Hospeda', subject: 'O que há de novo na Hospeda' }
    ]);
    for (const body of created.bodies) {
        expect(body.versionId).toBe(created.versions[0]?.id);
        expect(body.bodyJson).toMatchObject({
            type: 'doc',
            content: [
                {
                    type: 'paragraph',
                    content: [{ type: 'text', text: expect.stringMatching(/\S/) }]
                },
                { type: 'dynamicBlock', attrs: { blockKey: 'whats-new' } }
            ]
        });
    }

    expect(await up(ctx)).toMatchObject({ summary: 'What’s New template already exists' });
    expect(await read()).toEqual(created);
}
