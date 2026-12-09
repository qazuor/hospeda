import {
    eq,
    inArray,
    newsletterCampaignDeliveries,
    newsletterScheduleRunItems,
    newsletterScheduleRuns,
    newsletterScheduleVersions,
    sql
} from '@repo/db';
import {
    EntityTypeEnum,
    NewsletterScheduleFrequencyEnum,
    NewsletterScheduleRunDetailSchema,
    NewsletterScheduleRunStatusEnum,
    PermissionEnum,
    RoleEnum
} from '@repo/schemas';
import { createAdjustableClock } from '@repo/test-clock';
import { expect, it, vi } from 'vitest';
import { NewsletterScheduleAdminService } from '../../../src/services/newsletter/schedule/newsletter-schedule-admin.service.js';
import { executeTick } from '../../../src/services/newsletter/schedule/schedule-tick.service.js';
import { withServiceTransaction } from '../../../src/utils/transaction.js';
import { getServiceTestDb } from './helpers.js';
import { registerScheduleHistoryCases } from './newsletter-schedule-history.cases.js';
import {
    audience,
    renderNewsletterEmailFn,
    renderTiptapEmailFn,
    saved,
    scheduleFixture,
    slotAt,
    tick
} from './newsletter-schedule-run.fixtures.js';

const day = 86_400_000;
const hour = 3_600_000;

/** Register real PostgreSQL cases with the shared schedule harness. */
export function registerAdminScheduleCases({ creatorId }: { readonly creatorId: string }) {
    const actor = {
        id: creatorId,
        roles: [RoleEnum.ADMIN],
        permissions: [
            PermissionEnum.NEWSLETTER_SCHEDULE_VIEW,
            PermissionEnum.NEWSLETTER_SCHEDULE_WRITE,
            PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE,
            PermissionEnum.NEWSLETTER_CAMPAIGN_SEND
        ]
    };
    function setup({ start }: { readonly start: Date }) {
        const clock = createAdjustableClock({ start });
        const send = vi.fn(async () => ({ data: { sentTo: 'actor@example.com' } }));
        const getActorEmail = vi.fn(async () => 'actor@example.com');
        const { input } = tick({ ids: [] });
        const service = new NewsletterScheduleAdminService(
            {},
            {
                now: clock.now,
                port: input.deps.port,
                getActorEmail,
                renderNewsletterEmailFn,
                renderTiptapEmailFn,
                deliveryService: { sendTestEmailFromContent: send }
            }
        );
        return { clock, service, send, getActorEmail };
    }

    registerScheduleHistoryCases({
        creatorId,
        actor,
        makeService: () => setup({ start: slotAt }).service
    });

    it.each([
        'claimed',
        'generated'
    ] as const)('refuses lifecycle controls and paused recurrence edits with a %s run', async (status) => {
        const now = new Date(+slotAt + day);
        const { service } = setup({ start: now });
        const db = getServiceTestDb();
        for (const state of ['active', 'paused'] as const) {
            const { schedule, version } = await scheduleFixture({
                creatorId,
                patch: { state, pausedAt: state === 'paused' ? slotAt : null, maxEditions: 1 }
            });
            const target = { scheduleId: schedule.id };
            const runId = crypto.randomUUID();
            await db.insert(newsletterScheduleRuns).values([
                {
                    ...target,
                    id: runId,
                    versionId: version.id,
                    slotAt: new Date(+slotAt - 2 * day),
                    claimToken: crypto.randomUUID(),
                    status
                },
                {
                    ...target,
                    versionId: version.id,
                    slotAt: new Date(+slotAt - day),
                    claimToken: crypto.randomUUID(),
                    status: 'skipped_paused'
                }
            ]);
            const before = await saved(target);
            const control = state === 'active' ? 'pause' : 'resume';
            const results = [
                await service[control](actor, target),
                await service.end(actor, target)
            ];
            if (state === 'paused')
                results.push(
                    await service.changeRecurrence(actor, {
                        ...target,
                        data: {
                            recurrence: {
                                frequency: NewsletterScheduleFrequencyEnum.DAILY,
                                timeOfDayMinutes: 540
                            }
                        }
                    })
                );

            expect(results.map(({ error }) => error?.reason)).toEqual(
                results.map(() => 'SCHEDULE_RUN_IN_FLIGHT')
            );
            expect(await saved(target)).toEqual(before);
            await db
                .update(newsletterScheduleRuns)
                .set({ status: 'failed' })
                .where(eq(newsletterScheduleRuns.id, runId));
            expect((await service[control](actor, target)).data?.state).toBe(
                state === 'active' ? 'paused' : 'active'
            );
        }
    });

    it('preserves the missed Monday 09:00 slot when resuming after Tuesday 09:00', async () => {
        const monday = new Date('2026-11-30T12:00:00Z');
        const tuesday = new Date(+monday + day);
        const { service, clock } = setup({ start: new Date(+monday + 3 * hour + 60_000) });
        const { schedule } = await scheduleFixture({
            creatorId,
            patch: {
                timeOfDayMinutes: 540,
                nextSlotAt: monday,
                nextActionAt: monday,
                activatedAt: new Date(+monday - day)
            }
        });
        const target = { scheduleId: schedule.id };
        expect((await service.pause(actor, target)).data?.state).toBe('paused');
        clock.advance({ ms: day });

        const resumed = await service.resume(actor, target);

        expect(resumed.data?.nextSlotAt).toEqual(new Date(+tuesday + day));
        expect(await saved(target)).toMatchObject({
            campaigns: [],
            runs: [
                { slotAt: monday, status: 'missed', statusReason: 'outside_catch_up' },
                { slotAt: tuesday, status: 'skipped_paused', statusReason: 'paused' }
            ]
        });
    });

    it.each([
        false,
        true
    ])('resumes across three slots and preserves recorded history (concurrent tick: %s)', async (concurrentTick) => {
        const { service, clock } = setup({ start: new Date(+slotAt - hour) });
        const { schedule, version } = await scheduleFixture({
            creatorId,
            patch: { skipNextRun: true }
        });
        const target = { scheduleId: schedule.id };
        const paused = await service.pause(actor, target);
        expect(paused.data).toMatchObject({
            state: 'paused',
            pausedAt: clock.now(),
            nextActionAt: slotAt
        });
        const [existing] = await getServiceTestDb()
            .insert(newsletterScheduleRuns)
            .values({
                ...target,
                versionId: version.id,
                slotAt,
                claimToken: crypto.randomUUID(),
                status: 'skipped_paused',
                statusReason: 'paused'
            })
            .returning();
        clock.advance({ ms: 2 * day + 2 * hour });
        const { input } = tick({ ids: [], now: clock.now() });

        const [resumed, concurrent, ticking] = await Promise.all([
            service.resume(actor, target),
            service.resume(actor, target),
            concurrentTick
                ? executeTick(input)
                : Promise.resolve({ claimed: 0, missed: 0, failed: 0 })
        ]);

        expect([resumed, concurrent].filter(({ data }) => data !== undefined)).toHaveLength(1);
        expect([resumed, concurrent].find(({ error }) => error)?.error?.reason).toBe(
            'SCHEDULE_NOT_PAUSED'
        );
        expect(ticking).toMatchObject({ claimed: 0, missed: 0, failed: 0 });
        const snapshot = await saved(target);
        expect(snapshot.schedule).toMatchObject({
            state: 'active',
            nextSlotAt: new Date(+slotAt + 3 * day),
            pausedAt: null,
            skipNextRun: true
        });
        expect(snapshot.runs).toEqual(
            [0, 1, 2].map((offset) =>
                expect.objectContaining({
                    slotAt: new Date(+slotAt + offset * day),
                    status: 'skipped_paused',
                    isLate: false
                })
            )
        );
        expect(snapshot.runs[0]?.id).toBe(existing?.id);
        expect(snapshot.campaigns).toEqual([]);
    });

    it('preserves recorded rows and backfills elapsed pause slots when ending before the tick', async () => {
        const { service, clock } = setup({ start: slotAt });
        const { schedule } = await scheduleFixture({ creatorId });
        const target = { scheduleId: schedule.id };
        expect((await service.pause(actor, target)).data?.state).toBe('paused');
        await executeTick(tick({ ids: [], now: slotAt }).input);
        const before = await saved(target);
        expect(before.runs).toMatchObject([{ slotAt, status: 'skipped_paused' }]);

        clock.advance({ ms: day });
        const result = await service.end(actor, target);

        expect(result.data).toMatchObject({ state: 'ended', nextSlotAt: null, nextActionAt: null });
        const after = await saved(target);
        expect(after.runs).toEqual([
            before.runs[0],
            expect.objectContaining({
                slotAt: clock.now(),
                status: 'skipped_paused',
                isLate: false
            })
        ]);
        expect(after.campaigns).toEqual([]);
    });

    it.each([
        false,
        true
    ])('reports 3 en and 2 pt excluded (en enabled without body: %s)', async (enabled) => {
        const { service } = setup({ start: slotAt });
        const { schedule, version } = await scheduleFixture({ creatorId });
        const db = getServiceTestDb();
        if (enabled) {
            await db
                .update(newsletterScheduleVersions)
                .set({ enabledLocales: ['es', 'en'] })
                .where(eq(newsletterScheduleVersions.id, version.id));
        }
        const subscribers = await audience({ es: 10, en: 3, pt: 2 });
        const target = { scheduleId: schedule.id };

        const { data: preview } = await service.simulate(actor, target);
        await executeTick(tick().input);

        expect(preview).toMatchObject({
            versionNumber: 1,
            excludedByMissingLocale: { total: 5, byLocale: { en: 3, pt: 2 } }
        });
        expect(preview?.warnings).toEqual(enabled ? ['locale_without_body:en'] : []);
        const { campaigns } = await saved(target);
        expect(campaigns).toMatchObject([{ localeFilter: 'es', totalRecipients: 10 }]);
        const deliveries = await db
            .select()
            .from(newsletterCampaignDeliveries)
            .where(
                inArray(
                    newsletterCampaignDeliveries.campaignId,
                    campaigns.map(({ id }) => id)
                )
            );
        expect(deliveries.map(({ subscriberId }) => subscriberId).sort()).toEqual(
            subscribers
                .filter(({ locale }) => locale === 'es')
                .map(({ id }) => id)
                .sort()
        );
    });

    it('reads a consistent run detail when finalization commits between reads', async () => {
        const { service } = setup({ start: slotAt });
        const { schedule, version } = await scheduleFixture({ creatorId });
        const db = getServiceTestDb();
        const runId = crypto.randomUUID();
        const target = { scheduleId: schedule.id, runId };
        await db.insert(newsletterScheduleRuns).values({
            id: runId,
            scheduleId: schedule.id,
            versionId: version.id,
            slotAt,
            claimToken: crypto.randomUUID(),
            status: 'generated'
        });
        let reading: ReturnType<typeof service.getRun> | undefined;
        await db.transaction(async (tx) => {
            // Block only the item read, after the detail reader has selected the run.
            await tx.execute(
                sql`LOCK TABLE ${newsletterScheduleRunItems} IN ACCESS EXCLUSIVE MODE`
            );
            reading = service.getRun(actor, target);
            await vi.waitFor(async () => {
                const waiting = await tx.execute(sql`
                    SELECT pid FROM pg_locks
                    WHERE relation = 'newsletter_schedule_run_items'::regclass
                    AND mode = 'AccessShareLock' AND NOT granted
                `);
                expect(waiting.rows).toHaveLength(1);
            });
            await tx
                .update(newsletterScheduleRuns)
                .set({ status: 'sent', warnings: ['finalized'] })
                .where(eq(newsletterScheduleRuns.id, runId));
            await tx.insert(newsletterScheduleRunItems).values({
                runId,
                blockKey: 'test-block',
                entityType: EntityTypeEnum.ACCOMMODATION,
                entityId: crypto.randomUUID(),
                position: 0,
                isRepeat: false
            });
        });

        const overlapping = await reading;
        expect(overlapping?.data).toMatchObject({ run: { status: 'generated', warnings: [] } });
        expect(overlapping?.data?.itemsByBlock).toEqual({});
        expect((await service.getRun(actor, target)).data).toMatchObject({
            run: { status: 'sent', warnings: ['finalized'] },
            itemsByBlock: { 'test-block': [expect.objectContaining({ runId })] }
        });
    });

    it('rolls back both pause history and the resume transition with the caller transaction', async () => {
        const { service } = setup({ start: new Date(+slotAt + hour) });
        const { schedule } = await scheduleFixture({
            creatorId,
            patch: { state: 'paused', pausedAt: new Date(+slotAt - hour) }
        });
        const target = { scheduleId: schedule.id };
        const before = await saved(target);

        await expect(
            withServiceTransaction(async (ctx) => {
                const resumed = await service.resume(actor, target, ctx);
                expect(resumed.data?.state).toBe('active');
                throw new Error('Rollback resume');
            })
        ).rejects.toThrow('Rollback resume');

        expect(await saved(target)).toEqual(before);
    });

    it('consumes skip-next exactly once under concurrent ticks and sends the following slot', async () => {
        const { service } = setup({ start: new Date(+slotAt - hour) });
        const { schedule } = await scheduleFixture({ creatorId });
        const target = { scheduleId: schedule.id };
        await audience();

        expect((await service.skipNext(actor, target)).data?.skipNextRun).toBe(true);
        expect((await service.skipNext(actor, target)).data?.skipNextRun).toBe(true);
        await Promise.all([
            executeTick(tick({ ids: [] }).input),
            executeTick(tick({ ids: [] }).input)
        ]);
        await executeTick(tick({ ids: [], now: new Date(+slotAt + day) }).input);

        const snapshot = await saved(target);
        expect(snapshot.schedule?.skipNextRun).toBe(false);
        expect(snapshot.runs.map(({ status }) => status)).toEqual(['skipped_manual', 'sent']);
    });

    it('skips every slot before skip-until, sends at equality, and can clear the boundary', async () => {
        const { service } = setup({ start: new Date(+slotAt - hour) });
        const { schedule } = await scheduleFixture({ creatorId });
        const target = { scheduleId: schedule.id };
        await audience();
        const until = new Date(+slotAt + 2 * day);

        expect(
            (await service.skipUntil(actor, { ...target, until: until.toISOString() })).data
                ?.skipUntil
        ).toEqual(until);
        await executeTick(tick({ ids: [], now: until }).input);

        expect((await saved(target)).runs.map(({ status }) => status)).toEqual([
            'skipped_manual',
            'skipped_manual',
            'sent'
        ]);
        expect(
            (await service.skipUntil(actor, { ...target, until: null })).data?.skipUntil
        ).toBeNull();
    });

    it('ends permanently, duplicates as paused and masks foreign version and run IDs', async () => {
        const { service } = setup({ start: slotAt });
        const { schedule, version } = await scheduleFixture({
            creatorId,
            patch: { skipNextRun: true }
        });
        const target = { scheduleId: schedule.id };
        await executeTick(tick({ ids: [] }).input);
        const run = (await saved(target)).runs[0];
        if (!run) throw new Error('Missing run fixture');

        expect((await service.end(actor, target)).data).toMatchObject({
            state: 'ended',
            endedAt: slotAt,
            endedReason: 'manual',
            nextSlotAt: null,
            nextActionAt: null
        });
        expect((await service.resume(actor, target)).error?.reason).toBe('SCHEDULE_ENDED');
        const copy = (await service.duplicate(actor, target)).data;
        expect(copy).toMatchObject({
            schedule: { state: 'paused', duplicatedFromId: schedule.id },
            version: { versionNumber: 1 }
        });
        if (!copy) throw new Error('Missing copy');
        const foreign = { scheduleId: copy.schedule.id };
        expect(
            (await service.getVersion(actor, { ...foreign, versionId: version.id })).error?.code
        ).toBe('NOT_FOUND');
        expect((await service.getRun(actor, { ...foreign, runId: run.id })).error?.code).toBe(
            'NOT_FOUND'
        );
        expect(
            (await service.getVersion(actor, { ...target, versionId: version.id })).data?.bodies
        ).toHaveLength(1);
        expect((await service.listVersions(actor, target)).data?.items).toMatchObject([
            { id: version.id }
        ]);
        const sent = await service.listRuns(actor, {
            ...target,
            status: NewsletterScheduleRunStatusEnum.SENT
        });
        const skipped = await service.listRuns(actor, {
            ...target,
            status: NewsletterScheduleRunStatusEnum.SKIPPED_MANUAL
        });
        expect(sent.data?.items).toEqual([]);
        expect(skipped.data?.items).toMatchObject([{ id: run.id }]);
        expect(
            NewsletterScheduleRunDetailSchema.parse(
                (await service.getRun(actor, { ...target, runId: run.id })).data
            )
        ).toMatchObject({ run: { id: run.id }, itemsByBlock: {}, campaignIdsByLocale: {} });
    });

    it('test-sends simulated content with no writes and only resolves a default recipient when needed', async () => {
        const { service, send, getActorEmail } = setup({ start: slotAt });
        const { schedule } = await scheduleFixture({ creatorId });
        const target = { scheduleId: schedule.id };
        const before = await saved(target);

        const simulationId = (await service.simulate(actor, target)).data?.simulationId;
        if (!simulationId) throw new Error('Missing simulation ID');
        const sendPreview = (input: Readonly<{ locale: 'es' | 'pt'; toEmail?: string }>) =>
            service.testSendSimulation(actor, { ...target, simulationId, ...input });
        expect((await sendPreview({ locale: 'pt' })).error?.reason).toBe(
            'SIMULATION_LOCALE_NOT_GENERATED'
        );
        expect(send.mock.calls).toEqual([]);
        await sendPreview({ locale: 'es', toEmail: 'override@example.com' });
        expect(getActorEmail.mock.calls).toEqual([]);
        expect((await sendPreview({ locale: 'es' })).data).toEqual({
            sent: true,
            sentTo: 'actor@example.com'
        });

        expect(send.mock.calls).toEqual(
            ['override@example.com', 'actor@example.com'].map((toEmail) => [
                expect.objectContaining({
                    toEmail,
                    locale: 'es',
                    campaign: expect.objectContaining({ id: schedule.id, subject: 'Edition es' })
                })
            ])
        );
        expect(getActorEmail.mock.calls).toEqual([[{ actor }]]);
        expect(await saved(target)).toEqual(before);
    });
}
