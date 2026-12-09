import {
    eq,
    inArray,
    newsletterCampaignDeliveries,
    newsletterScheduleRunItems,
    newsletterScheduleRuns,
    newsletterSchedules,
    newsletterSubscribers,
    users
} from '@repo/db';
import { ResolvedNewsletterContentSchema } from '@repo/schemas';
import { createAdjustableClock } from '@repo/test-clock';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderCampaignContent } from '../../../src/services/newsletter/dynamic/render-campaign-content.js';
import { getCalendar } from '../../../src/services/newsletter/schedule/schedule-calendar.js';
import { executeRun } from '../../../src/services/newsletter/schedule/schedule-run.engine.js';
import { claimRun } from '../../../src/services/newsletter/schedule/schedule-run.repository.js';
import { executeTick } from '../../../src/services/newsletter/schedule/schedule-tick.service.js';
import { simulateRun } from '../../../src/services/newsletter/schedule/simulate-run.js';
import { closeServiceTestPool, getServiceTestDb, seedAccommodation } from './helpers.js';
import { registerCalendarCases } from './newsletter-schedule-calendar.cases.js';
import { registerRecoveryHandoffCases } from './newsletter-schedule-recovery.cases.js';
import {
    audience,
    latch,
    renderNewsletterEmailFn,
    renderTiptapEmailFn,
    saved,
    scheduleFixture,
    slotAt,
    tick
} from './newsletter-schedule-run.fixtures.js';

const creatorId = crypto.randomUUID();
const hour = 3_600_000;
let ids: string[];

describe('recurring newsletter tick and simulation (real PostgreSQL)', () => {
    beforeAll(async () => {
        const db = getServiceTestDb();
        await db.insert(users).values({
            id: creatorId,
            email: `${creatorId}@schedule.test`,
            displayName: 'Schedule fixture',
            lifecycleState: 'ACTIVE'
        });
        const first = await seedAccommodation(db);
        const second = await seedAccommodation(db);
        ids = [first.accommodationId, second.accommodationId];
    });

    afterEach(async () => {
        const db = getServiceTestDb();
        // The harness drops the disposable DB. Keep fixtures from earlier cases out of subsequent ticks.
        await db
            .update(newsletterSchedules)
            .set({ deletedAt: slotAt })
            .where(eq(newsletterSchedules.createdBy, creatorId));
        await db.delete(newsletterSubscribers);
    });
    afterAll(closeServiceTestPool);

    registerRecoveryHandoffCases({ creatorId, getItemIds: () => ids });
    registerCalendarCases({ creatorId });

    it('renders the identical localized edition, including hidden blocks and repeats, without writes', async () => {
        const fixture = await scheduleFixture({
            creatorId,
            locales: ['es', 'pt'],
            dynamic: true,
            patch: { skipNextRun: true }
        });
        const scheduleId = fixture.schedule.id;
        await audience({ es: 1, pt: 1 });
        const previous = new Date(slotAt.getTime() - 24 * hour);
        const db = getServiceTestDb();
        const [sent] = await db
            .insert(newsletterScheduleRuns)
            .values({
                scheduleId,
                versionId: fixture.version.id,
                slotAt: previous,
                status: 'sent',
                sentAt: previous,
                claimToken: crypto.randomUUID()
            })
            .returning();
        if (!sent || !ids[0]) throw new Error('Missing sent fixture');
        await db.insert(newsletterScheduleRunItems).values({
            runId: sent.id,
            blockKey: 'newest-block',
            entityType: 'ACCOMMODATION',
            entityId: ids[0],
            position: 0,
            isRepeat: false
        });
        const { input } = tick({ ids });
        const before = await saved({ scheduleId });

        const preview = await simulateRun({
            scheduleId,
            now: slotAt,
            port: input.deps.port,
            renderNewsletterEmailFn,
            renderTiptapEmailFn
        });

        expect(await saved({ scheduleId })).toEqual(before);
        expect(preview.nextSlotHasSkipNextRun).toBe(true);
        expect(preview.wouldSkip).toBeNull();
        expect(preview.report.blocks).toMatchObject([{ repeatsUsed: 1 }, { action: 'hide_block' }]);
        const claim = await claimRun({
            scheduleId,
            versionId: fixture.version.id,
            slotAt,
            claimToken: input.tickRunId,
            claimedAt: slotAt
        });
        if (!claim) throw new Error('Missing claim');
        expect(
            await executeRun({ ...fixture, ...input.deps, now: slotAt, slotAt, runId: claim.id })
        ).toEqual({ status: 'sent' });
        const real = await saved({ scheduleId });
        expect(real.campaigns.map(({ localeFilter }) => localeFilter)).toEqual(['es', 'pt']);
        for (const campaign of real.campaigns) {
            const snapshot = ResolvedNewsletterContentSchema.parse(campaign.resolvedBodyJson);
            const { bodyHtml } = await renderCampaignContent({
                bodyJson: campaign.bodyJson,
                resolvedBodyJson: snapshot,
                locale: campaign.localeFilter === 'pt' ? 'pt' : 'es',
                renderNewsletterEmailFn,
                renderTiptapEmailFn
            });
            expect(
                preview.perLocale.find(({ locale }) => locale === campaign.localeFilter)
            ).toEqual({
                locale: campaign.localeFilter,
                subject: campaign.subject,
                html: bodyHtml,
                itemsByBlock: { 'newest-block': [ids[1], ids[0]], 'hidden-block': [] }
            });
            expect(snapshot.blocks).toMatchObject([
                { itemIds: [ids[1], ids[0]], hidden: false },
                { itemIds: [], hidden: true }
            ]);
        }
        expect(real.items.filter(({ runId }) => runId === claim.id)).toMatchObject([
            { entityId: ids[1], isRepeat: false },
            { entityId: ids[0], isRepeat: true }
        ]);
    });

    it('reports 3 en and 2 pt excluded, and dispatches only the 10 es subscribers', async () => {
        const { schedule } = await scheduleFixture({ creatorId });
        const subscribers = await audience({ es: 10, en: 3, pt: 2 });
        const { input } = tick();

        const preview = await simulateRun({
            scheduleId: schedule.id,
            now: slotAt,
            port: input.deps.port,
            renderNewsletterEmailFn,
            renderTiptapEmailFn
        });
        await executeTick(input);

        expect(preview.excludedByMissingLocale).toEqual({ total: 5, byLocale: { en: 3, pt: 2 } });
        const { campaigns } = await saved({ scheduleId: schedule.id });
        expect(campaigns).toMatchObject([{ localeFilter: 'es', totalRecipients: 10 }]);
        const deliveries = await getServiceTestDb()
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

    it('projects remaining editions, respecting a skipped slot and inclusive endsAt', async () => {
        const { schedule } = await scheduleFixture({
            creatorId,
            patch: { frequency: 'weekly', weekday: 2, maxEditions: 2, editionsSent: 1 }
        });
        const now = new Date(slotAt.getTime() - hour);

        const calendar = await getCalendar({ scheduleId: schedule.id, now, count: 3 });

        expect(calendar).toMatchObject([
            { localDate: '2026-12-01', slotAt, skipped: false, afterEnd: false, draftAt: null },
            { localDate: '2026-12-08', afterEnd: true },
            { localDate: '2026-12-15', afterEnd: true }
        ]);
        await getServiceTestDb()
            .update(newsletterSchedules)
            .set({ skipNextRun: true, endsAt: new Date('2026-12-08T11:00:00Z') })
            .where(eq(newsletterSchedules.id, schedule.id));
        expect(await getCalendar({ scheduleId: schedule.id, now, count: 3 })).toMatchObject([
            { skipped: true, afterEnd: false },
            { skipped: false, afterEnd: false },
            { afterEnd: true }
        ]);
        for (const delay of [5 * 60_000, 0]) {
            expect(
                await getCalendar({
                    scheduleId: schedule.id,
                    now: new Date(+slotAt + delay),
                    count: 2
                })
            ).toMatchObject([
                { slotAt, skipped: true, afterEnd: false },
                { localDate: '2026-12-08', skipped: false, afterEnd: false }
            ]);
        }
    });

    it('claims only once across two ticks and prevents the loser from overtaking dispatch', async () => {
        const first = await scheduleFixture({
            creatorId,
            locales: ['es', 'pt'],
            dynamic: true,
            softCapPolicy: 'respect'
        });
        // Same slot, but deterministic due order despite randomly generated IDs.
        const second = await scheduleFixture({
            creatorId,
            locales: ['es', 'pt'],
            softCapPolicy: 'respect'
        });
        await getServiceTestDb()
            .update(newsletterSchedules)
            .set({ nextActionAt: new Date(slotAt.getTime() - 1) })
            .where(eq(newsletterSchedules.id, first.schedule.id));
        const subscribers = await audience({ es: 2, pt: 1 });
        const entered = latch();
        const release = latch();
        const winning = tick({
            ids,
            gate: async () => {
                entered.resolve();
                await release.promise;
            }
        });
        const losing = tick({ ids });

        const owner = executeTick(winning.input);
        const racer = async () => {
            try {
                await Promise.race([
                    entered.promise,
                    owner.then(() => {
                        throw new Error('Owner finished before reaching resolution barrier');
                    })
                ]);
                const preview = await executeTick({
                    now: slotAt,
                    tickRunId: losing.input.tickRunId,
                    dryRun: true
                });
                const live = await executeTick(losing.input);
                return { preview, live };
            } finally {
                release.resolve();
            }
        };
        const [won, { preview, live: lost }] = await Promise.all([owner, racer()]);

        expect(won).toMatchObject({ claimed: 2, skipped: 1, failed: 0 });
        expect(lost).toMatchObject({ claimed: 0, failed: 0 });
        expect(preview).toEqual(lost);
        expect(losing.enqueueBatches).not.toHaveBeenCalled();
        expect(winning.enqueueBatches).toHaveBeenCalledTimes(2);
        const real = await saved({ scheduleId: first.schedule.id });
        expect(real.runs).toMatchObject([
            { slotAt, claimToken: winning.input.tickRunId, status: 'sent' }
        ]);
        expect(real.campaigns).toMatchObject([
            { localeFilter: 'es', totalRecipients: 2 },
            { localeFilter: 'pt', totalRecipients: 1 }
        ]);
        const deliveryRows = await getServiceTestDb()
            .select()
            .from(newsletterCampaignDeliveries)
            .where(
                inArray(
                    newsletterCampaignDeliveries.campaignId,
                    real.campaigns.map(({ id }) => id)
                )
            );
        expect(deliveryRows.map(({ subscriberId }) => subscriberId).sort()).toEqual(
            subscribers.map(({ id }) => id).sort()
        );
        const later = await saved({ scheduleId: second.schedule.id });
        expect(later.runs).toMatchObject([{ status: 'skipped_empty' }]);
        expect(later.campaigns).toMatchObject([{ status: 'cancelled' }, { status: 'cancelled' }]);
    });

    it('recovers only the latest due slot, finalizes maxEditions and can dry-run without writes', async () => {
        const { schedule } = await scheduleFixture({ creatorId, patch: { maxEditions: 1 } });
        await audience();
        const clock = createAdjustableClock({ start: slotAt });
        clock.advance({ ms: 50.5 * hour });
        const { input } = tick({ now: clock.now() });

        const preview = await executeTick({
            now: clock.now(),
            tickRunId: input.tickRunId,
            dryRun: true
        });
        expect(preview).toEqual({ processed: 1, claimed: 1, missed: 2, skipped: 0, failed: 0 });
        expect((await saved({ scheduleId: schedule.id })).runs).toEqual([]);
        const result = await executeTick(input);

        expect(result).toEqual(preview);
        const real = await saved({ scheduleId: schedule.id });
        expect(real.runs).toMatchObject([
            { status: 'missed' },
            { status: 'missed' },
            { status: 'sent', isLate: true }
        ]);
        expect(real.schedule).toMatchObject({
            state: 'ended',
            endedReason: 'max_editions',
            editionsSent: 1,
            nextSlotAt: null,
            nextActionAt: null
        });
    });

    it('atomically consumes the manual skip only for the inserted skip, and advances the cursor', async () => {
        const first = await scheduleFixture({ creatorId, patch: { skipNextRun: true } });
        const existing = await scheduleFixture({ creatorId, patch: { skipNextRun: true } });
        const { input } = tick();
        await getServiceTestDb().insert(newsletterScheduleRuns).values({
            scheduleId: existing.schedule.id,
            versionId: existing.version.id,
            slotAt,
            status: 'missed',
            claimToken: crypto.randomUUID()
        });

        const results = await Promise.all([
            executeTick(input),
            executeTick({ ...input, tickRunId: crypto.randomUUID() })
        ]);

        expect(results.reduce((total, result) => total + result.skipped, 0)).toBe(1);
        expect(await saved({ scheduleId: first.schedule.id })).toMatchObject({
            schedule: {
                skipNextRun: false,
                nextSlotAt: new Date('2026-12-02T11:00:00Z'),
                nextActionAt: new Date('2026-12-02T11:00:00Z')
            },
            runs: [{ status: 'skipped_manual', statusReason: 'skip_next_run' }],
            campaigns: []
        });
        expect(await saved({ scheduleId: existing.schedule.id })).toMatchObject({
            schedule: { skipNextRun: true },
            runs: [{ status: 'missed' }],
            campaigns: []
        });
    });

    it('fails an old empty claim without sending or reopening its slot; leaves the 15-minute boundary alone', async () => {
        const old = await scheduleFixture({ creatorId });
        const boundary = await scheduleFixture({ creatorId });
        const { input, enqueueBatches } = tick({ now: new Date(slotAt.getTime() + 20 * 60_000) });
        await Promise.all(
            [old, boundary].map((fixture, index) =>
                claimRun({
                    scheduleId: fixture.schedule.id,
                    versionId: fixture.version.id,
                    slotAt,
                    claimToken: crypto.randomUUID(),
                    claimedAt: new Date(slotAt.getTime() + index * 5 * 60_000)
                })
            )
        );

        const result = await executeTick(input);

        expect(result).toMatchObject({ failed: 1, claimed: 0 });
        expect(enqueueBatches).not.toHaveBeenCalled();
        expect(await saved({ scheduleId: old.schedule.id })).toMatchObject({
            campaigns: [],
            runs: [
                { status: 'failed', statusReason: 'stale_claim', report: { error: 'stale_claim' } }
            ]
        });
        expect(await saved({ scheduleId: boundary.schedule.id })).toMatchObject({
            campaigns: [],
            runs: [{ status: 'claimed' }]
        });
        // Do not leave the boundary fixture eligible for reconciliation in another test.
        await getServiceTestDb()
            .update(newsletterScheduleRuns)
            .set({ status: 'failed' })
            .where(eq(newsletterScheduleRuns.scheduleId, boundary.schedule.id));
    });

    it.each([
        false,
        true
    ])('reconciles a stale generated run once (final slot due: %s)', async (finalSlotDue) => {
        const lastSlot = new Date(+slotAt + 24 * hour);
        const { schedule } = await scheduleFixture({
            creatorId,
            dynamic: true,
            patch: { endsAt: finalSlotDue ? lastSlot : null }
        });
        await audience();
        const first = tick({ ids });
        expect(await executeTick(first.input)).toMatchObject({ failed: 0, claimed: 1 });
        const db = getServiceTestDb();
        const { runs } = await saved({ scheduleId: schedule.id });
        const run = runs[0];
        if (!run) throw new Error('Missing sent run');
        await db
            .delete(newsletterScheduleRunItems)
            .where(eq(newsletterScheduleRunItems.runId, run.id));
        await db
            .update(newsletterScheduleRuns)
            .set({ status: 'generated', sentAt: null })
            .where(eq(newsletterScheduleRuns.id, run.id));
        await db
            .update(newsletterSchedules)
            .set({ editionsSent: 0, nextSlotAt: slotAt, nextActionAt: slotAt })
            .where(eq(newsletterSchedules.id, schedule.id));
        const recovery = tick({
            ids,
            now: finalSlotDue ? new Date(+lastSlot + 5 * 60_000) : new Date(+slotAt + hour)
        });

        const results = await Promise.all([
            executeTick(recovery.input),
            executeTick({ ...recovery.input, tickRunId: crypto.randomUUID() })
        ]);

        expect(results.map(({ failed }) => failed)).toEqual([0, 0]);
        if (finalSlotDue) {
            expect(recovery.enqueueBatches).toHaveBeenCalledTimes(1);
            expect(await saved({ scheduleId: schedule.id })).toMatchObject({
                schedule: {
                    editionsSent: 2,
                    state: 'ended',
                    endedReason: 'ends_at',
                    nextSlotAt: null
                },
                runs: [
                    { status: 'sent', report: { reconciled: 'sent' } },
                    { slotAt: lastSlot, isLate: true, status: 'sent' }
                ]
            });
            return;
        }
        expect(results.map(({ claimed }) => claimed)).toEqual([0, 0]);
        expect(recovery.enqueueBatches).not.toHaveBeenCalled();
        expect(await saved({ scheduleId: schedule.id })).toMatchObject({
            schedule: { editionsSent: 1, nextSlotAt: new Date('2026-12-02T11:00:00Z') },
            runs: [{ status: 'sent', report: { reconciled: 'sent' } }],
            campaigns: [{ status: 'sending' }],
            items: ids.map((entityId) => ({ entityId, isRepeat: false }))
        });
    });

    it('continues after an individual resolver failure and applies endsAt', async () => {
        const broken = await scheduleFixture({
            creatorId,
            dynamic: true,
            patch: { nextActionAt: new Date(slotAt.getTime() - 1) }
        });
        const healthy = await scheduleFixture({ creatorId, patch: { endsAt: slotAt } });
        await audience();
        const { input } = tick({
            gate: async () => {
                throw new Error('Unavailable resolver');
            }
        });

        const result = await executeTick(input);

        expect(result).toMatchObject({ processed: 2, claimed: 2, failed: 1 });
        expect(await saved({ scheduleId: broken.schedule.id })).toMatchObject({
            runs: [{ status: 'failed' }],
            campaigns: []
        });
        expect(await saved({ scheduleId: healthy.schedule.id })).toMatchObject({
            runs: [{ status: 'sent' }],
            schedule: { state: 'ended', endedReason: 'ends_at', nextActionAt: null }
        });
    });
});
