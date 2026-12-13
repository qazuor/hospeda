import {
    eq,
    getDb,
    newsletterCampaignDeliveries,
    newsletterCampaigns,
    newsletterScheduleBodies,
    newsletterScheduleRunItems,
    newsletterScheduleRuns,
    newsletterSchedules,
    newsletterScheduleVersions,
    newsletterSubscribers,
    SYSTEM_USER_ID,
    userRole,
    users,
    WHATS_NEW_SCHEDULE_ID
} from '@repo/db';
import { renderNewsletterEmail } from '@repo/notifications';
import type { WhatsNewEntry } from '@repo/schemas';
import { ServiceErrorCode } from '@repo/schemas';
import type { DeliveryBatchPayload, DynamicSourcePort, NewsletterQueue } from '@repo/service-core';
import {
    executeTick,
    generateScheduleOptOutToken,
    generateUnsubscribeToken,
    NewsletterCampaignService,
    NewsletterDeliveryService
} from '@repo/service-core';
import { createAdjustableClock } from '@repo/test-clock';
import { Hono } from 'hono';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { up as migrateWhatsNewNewsletter } from '../../../../../packages/seed/src/data-migrations/0213-hos-2940-whats-new-template';
import { buildMigrationContext } from '../../../../../packages/seed/src/data-migrations/context';
import { seedWhatsNewNewsletter } from '../../../../../packages/seed/src/required/whatsNewNewsletter.seed';
import { newsletterPublicRoutes } from '../../../src/routes/newsletter/public';
import { renderAttributedCampaignEmail } from '../../../src/services/newsletter/delivery-factory';
import { resolveFirstEditionNoticeCopy } from '../../../src/services/newsletter/first-edition-notice-copy';
import { createWhatsNewSource } from '../../../src/services/newsletter/whats-new-source';
import { testDb } from '../../e2e/setup/test-database';
import { expectSegmentedRunDetail } from './schedule-run-detail.assertions';
import { expectMigrationFirstSeed } from './whats-new-seed-migration.assertions';

const secret = 'disposable-newsletter-http-fixture-key';
vi.mock('../../../src/utils/env', async (original) => {
    const actual = await original<typeof import('../../../src/utils/env')>();
    return {
        ...actual,
        env: {
            ...actual.env,
            HOSPEDA_NEWSLETTER_HMAC_SECRET: 'disposable-newsletter-http-fixture-key'
        }
    };
});

beforeAll(() => testDb.setup());
afterAll(() => testDb.teardown());

it(
    'creates the complete template via the data migration before any baseline seed',
    expectMigrationFirstSeed
);

it('rejects a scoped token at the real global unsubscribe URL without changing the subscriber', async () => {
    const db = getDb();
    const subscriberId = crypto.randomUUID();
    await db
        .insert(newsletterSubscribers)
        .values({ id: subscriberId, email: `${subscriberId}@example.test`, status: 'active' });
    const read = () =>
        db.select().from(newsletterSubscribers).where(eq(newsletterSubscribers.id, subscriberId));
    const before = await read();
    const token = generateScheduleOptOutToken({
        subscriberId,
        scheduleId: crypto.randomUUID(),
        channel: 'email',
        secret
    });
    const path = '/api/v1/public/newsletter';
    const app = new Hono().route(path, newsletterPublicRoutes);

    const json = await app.request(`${path}/unsubscribe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token })
    });
    expect(await read()).toEqual(before);
    const oneClick = await app.request(`${path}/unsubscribe?token=${encodeURIComponent(token)}`, {
        method: 'POST',
        body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' })
    });
    expect(await read()).toEqual(before);

    for (const response of [json, oneClick]) {
        expect(response.status).toBe(401);
        expect(await response.json()).toMatchObject({
            error: { code: 'UNAUTHORIZED', reason: 'NEWSLETTER_TOKEN_INVALID' }
        });
    }

    const global = generateUnsubscribeToken({ subscriberId, channel: 'email', secret });
    const control = await app.request(`${path}/unsubscribe?token=${encodeURIComponent(global)}`, {
        method: 'POST',
        body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' })
    });
    expect(control.status).toBe(200);
    expect(await read()).toMatchObject([{ status: 'unsubscribed' }]);
});

it('seeds a paused system template, idempotently, and ticks Thursday at 13:00 UTC', async () => {
    const db = getDb();
    await expect(seedWhatsNewNewsletter()).rejects.toThrow('requires the system user');
    await db
        .insert(users)
        .values({ id: SYSTEM_USER_ID, email: 'system@example.test', displayName: 'System' });

    expect(await seedWhatsNewNewsletter()).toBe(true);
    const read = () =>
        db
            .select()
            .from(newsletterSchedules)
            .where(eq(newsletterSchedules.id, WHATS_NEW_SCHEDULE_ID));
    const [schedule] = await read();
    expect(await seedWhatsNewNewsletter()).toBe(false);
    expect(await read()).toEqual([schedule]);
    expect(schedule).toMatchObject({
        state: 'paused',
        frequency: 'weekly',
        weekday: 4,
        timeOfDayMinutes: 600,
        createdBy: SYSTEM_USER_ID
    });
    if (!schedule?.currentVersionId) throw new Error('Missing seed version');
    const [version] = await db
        .select()
        .from(newsletterScheduleVersions)
        .where(eq(newsletterScheduleVersions.id, schedule.currentVersionId));
    const bodies = await db
        .select()
        .from(newsletterScheduleBodies)
        .where(eq(newsletterScheduleBodies.versionId, schedule.currentVersionId));
    expect(version).toMatchObject({
        sendMode: 'auto',
        segmentBy: 'roles',
        softCapPolicy: 'ignore',
        contentType: 'productNews',
        blocks: [{ entityType: 'WHATS_NEW', count: 1 }]
    });
    expect(bodies.map(({ subject }) => subject).sort()).toEqual([
        'O que há de novo na Hospeda',
        'Qué hay de nuevo en Hospeda',
        'What’s new at Hospeda'
    ]);

    const { NewsletterScheduleService, createSystemActor } = await import('@repo/service-core');
    const { PermissionEnum } = await import('@repo/schemas');
    const service = new NewsletterScheduleService(
        {},
        { now: () => new Date('2026-12-10T12:59:00Z') }
    );
    const actor = createSystemActor({
        jobId: 'newsletter-test',
        permissions: [PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE]
    });
    expect(
        await db.transaction(async (tx) =>
            migrateWhatsNewNewsletter(await buildMigrationContext({ db: tx, actor }))
        )
    ).toMatchObject({ summary: 'What’s New template already exists' });
    expect(
        (await service.activate(actor, { scheduleId: WHATS_NEW_SCHEDULE_ID })).error
    ).toBeUndefined();
    expect((await read())[0]?.nextSlotAt?.toISOString()).toBe('2026-12-10T13:00:00.000Z');
});

it('dispatches localized role segments once and honors both unsubscribe links from the first edition', async () => {
    const db = getDb();
    const clock = createAdjustableClock({ start: new Date('2026-12-10T13:00:00Z') });
    const owners = await db
        .insert(users)
        .values(
            ['host', 'editor'].map((name) => ({ email: `${name}@digest.test`, displayName: name }))
        )
        .returning();
    const [host, editor] = owners;
    if (!host || !editor) throw new Error('Missing accounts');
    await db.insert(userRole).values([
        { userId: host.id, role: 'HOST' },
        { userId: host.id, role: 'VENUE_OWNER' },
        { userId: editor.id, role: 'EDITOR' }
    ]);
    const people = await db
        .insert(newsletterSubscribers)
        .values([
            {
                email: host.email,
                userId: host.id,
                locale: 'en',
                status: 'active',
                source: 'migration'
            },
            {
                email: editor.email,
                userId: editor.id,
                locale: 'en',
                status: 'active',
                source: 'migration'
            },
            { email: 'guest@digest.test', locale: 'en', status: 'active' },
            { email: 'br@digest.test', locale: 'pt', status: 'active', source: 'migration' }
        ])
        .returning();
    const entries = (week: number): WhatsNewEntry[] => {
        const publishedAt = new Date(Date.UTC(2026, 11, 10 + week * 7, 13)).toISOString();
        const localized: Pick<WhatsNewEntry, 'id' | 'roles' | 'title'>[] = [
            {
                id: `tourist-${week}`,
                roles: ['USER'],
                title: { es: 'Turismo ES', en: 'Tourist EN', pt: 'Turismo PT' }
            },
            { id: `host-${week}`, roles: ['HOST'], title: { es: 'Host ES', en: 'Host EN' } },
            {
                id: `venue-${week}`,
                roles: ['VENUE_OWNER'],
                title: { es: 'Venue ES', en: 'Venue EN' }
            }
        ];
        return localized.slice(week === 2 ? 1 : 0).map(({ roles, ...row }) => ({
            ...row,
            roles,
            section: 'traveler' as const,
            publishedAt,
            highlight: false,
            body: { es: 'Detalle' }
        }));
    };
    const port = createWhatsNewSource({ entries: [0, 1, 2, 4].flatMap(entries) });
    const queue = {
        addBulk: vi.fn<NewsletterQueue['addBulk']>().mockResolvedValue([])
    };
    const messages = new Map<string, DeliveryBatchPayload['messageVersions'][number]>();
    const worker = new NewsletterDeliveryService(
        {},
        {
            queue,
            apiKey: 'fixture',
            apiUrl: 'https://api.example.test',
            hmacSecret: secret,
            renderNewsletterEmailFn: renderNewsletterEmail,
            renderCampaignEmailFn: renderAttributedCampaignEmail,
            firstEditionNoticeCopyFn: resolveFirstEditionNoticeCopy,
            sendBatchFn: async ({ payload }) => {
                for (const message of payload.messageVersions)
                    messages.set(message.to.email, message);
                return {
                    statusCode: 200,
                    messageIds: payload.messageVersions.map(({ to }) => ({
                        email: to.email,
                        messageId: crypto.randomUUID()
                    }))
                };
            }
        }
    );
    const runEdition = async (fault?: 'lost-ack' | 'hard-error') => {
        messages.clear();
        queue.addBulk.mockClear();
        if (fault === 'lost-ack')
            queue.addBulk.mockRejectedValueOnce(new Error('Lost queue acknowledgement'));
        const attempts: string[] = [];
        const input = {
            now: clock.now(),
            tickRunId: crypto.randomUUID(),
            shouldStop: () => false,
            deps: {
                port,
                deliveryService: worker,
                createCampaignService: ({
                    port,
                    now
                }: {
                    readonly port: DynamicSourcePort;
                    readonly now: Date;
                }) => {
                    const service = new NewsletterCampaignService(
                        {},
                        { dynamicSourcePort: port, now: () => now, deliveryService: worker }
                    );
                    return {
                        send: (...args: Parameters<NewsletterCampaignService['send']>) => {
                            attempts.push(args[1].id);
                            const items = args[1].previewSelection?.[0]?.itemIds;
                            if (fault === 'hard-error' && items?.length === 3) {
                                return Promise.resolve({
                                    error: {
                                        code: ServiceErrorCode.INTERNAL_ERROR,
                                        message: 'Failed before reserving'
                                    }
                                });
                            }
                            return service.send(...args);
                        }
                    };
                }
            }
        };
        const results = await Promise.all([
            executeTick(input),
            executeTick({ ...input, tickRunId: crypto.randomUUID() })
        ]);
        expect(results.reduce((total, { failed }) => total + failed, 0)).toBe(fault ? 1 : 0);
        if (fault === 'lost-ack') {
            const original = queue.addBulk.mock.calls[0]?.[0];
            const attempts = queue.addBulk.mock.calls.length;
            expect(attempts).toBe(2);
            expect(original?.[0]?.opts?.jobId).toBeTruthy();
            const recovery = await executeTick({
                ...input,
                tickRunId: crypto.randomUUID(),
                now: new Date(+clock.now() + 16 * 60_000)
            });
            expect(recovery.failed).toBe(0);
            expect(queue.addBulk.mock.calls.slice(attempts)).toEqual([[original]]);
        }
        const [run] = await db
            .select()
            .from(newsletterScheduleRuns)
            .where(eq(newsletterScheduleRuns.slotAt, clock.now()));
        if (!run) throw new Error('Missing run');
        const campaigns = await db
            .select()
            .from(newsletterCampaigns)
            .where(eq(newsletterCampaigns.runId, run.id));
        const recipients: string[] = [];
        for (const campaign of campaigns) {
            if (campaign.status === 'cancelled') continue;
            const delivery = await db
                .select()
                .from(newsletterCampaignDeliveries)
                .where(eq(newsletterCampaignDeliveries.campaignId, campaign.id));
            recipients.push(...delivery.map(({ subscriberId }) => subscriberId));
            expect(
                (
                    await worker.processBatch({
                        campaignId: campaign.id,
                        deliveryIds: delivery.map(({ id }) => id)
                    })
                ).data?.delivered
            ).toBe(delivery.length);
        }
        return { run, campaigns, recipients, attempts };
    };

    const first = await runEdition();

    expect(first.run.status).toBe('sent');
    expect(first.campaigns).toHaveLength(3);
    expect(first.campaigns.map(({ segmentKey }) => segmentKey)).toEqual(
        expect.arrayContaining([expect.stringMatching(/^[a-f0-9]{64}$/)])
    );
    expect(first.recipients.sort()).toEqual(people.map(({ id }) => id).sort());
    const history = await db
        .select()
        .from(newsletterScheduleRunItems)
        .where(eq(newsletterScheduleRunItems.runId, first.run.id));
    expect.soft(history).toEqual([]);
    expect(messages.get(host.email)?.htmlContent).toContain('Tourist EN');
    expect(messages.get(host.email)?.htmlContent).toContain('Host EN');
    expect(messages.get(host.email)?.htmlContent).toContain('Venue EN');
    expect(messages.get(editor.email)?.htmlContent).not.toContain('Host EN');
    expect(messages.get('guest@digest.test')?.htmlContent).not.toContain('Host EN');
    expect(messages.get('guest@digest.test')?.htmlContent).not.toContain('unsubscribe here');
    expect(messages.get('br@digest.test')?.htmlContent).toContain('Turismo PT');
    expect
        .soft(messages.get('br@digest.test')?.htmlContent)
        .toMatch(/>cancelar sua inscrição aqui<\/a>\./);
    const editorMessage = messages.get(editor.email);
    const hostHtml = messages.get(host.email)?.htmlContent ?? '';
    const noticeMarker = 'unsubscribe here';
    const introMarker = 'at Hospeda this week.';
    expect(hostHtml).toContain(noticeMarker);
    expect(hostHtml).toContain(introMarker);
    expect(hostHtml.indexOf(noticeMarker)).toBeLessThan(hostHtml.indexOf(introMarker));
    expect
        .soft(hostHtml)
        .toMatch(/href="[^"]*\/en\/newsletter\/unsubscribe\/[^"]*"[^>]*>unsubscribe here<\/a>\./);

    const path = '/api/v1/public/newsletter';
    const app = new Hono().route(path, newsletterPublicRoutes);
    const scopedLink = editorMessage?.htmlContent.match(
        /href="([^"]*\/newsletter\/baja-resumen\/[^"]*)"/
    )?.[1];
    const globalMessage = messages.get('br@digest.test');
    const globalLink = globalMessage?.headers?.['List-Unsubscribe']?.slice(1, -1);
    expect(globalMessage?.headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    if (!scopedLink || !globalLink) throw new Error('Missing unsubscribe links');
    const scoped = await app.request(`${path}/schedule-optout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: new URL(scopedLink).searchParams.get('token') })
    });
    expect(scoped.status).toBe(200);
    expect(
        (
            await db
                .select()
                .from(newsletterSubscribers)
                .where(eq(newsletterSubscribers.email, editor.email))
        )[0]?.status
    ).toBe('active');
    const global = await app.request(globalLink, {
        method: 'POST',
        body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' })
    });
    expect(global.status).toBe(200);
    expect(
        (
            await db
                .select()
                .from(newsletterSubscribers)
                .where(eq(newsletterSubscribers.email, 'br@digest.test'))
        )[0]?.status
    ).toBe('unsubscribed');

    clock.advance({ ms: 7 * 86_400_000 });
    const second = await runEdition('lost-ack');
    expect(second.run.status).toBe('sent');
    expect(second.recipients).toHaveLength(2);
    expect(messages.get(host.email)?.htmlContent).not.toContain('unsubscribe here');
    expect(messages.has(editor.email)).toBe(false);

    // The notice opens the browser confirmation page; its confirmation POST uses this token.
    const confirmationLink = editorMessage?.htmlContent.match(
        /href="([^"]*\/en\/newsletter\/unsubscribe\/[^"]*)"[^>]*>unsubscribe here<\/a>/
    )?.[1];
    if (confirmationLink) {
        const confirmation = await app.request(`${path}/unsubscribe`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ token: new URL(confirmationLink).searchParams.get('token') })
        });
        expect(confirmation.status).toBe(200);
        const [confirmed] = await db
            .select()
            .from(newsletterSubscribers)
            .where(eq(newsletterSubscribers.email, editor.email));
        expect(confirmed?.status).toBe('unsubscribed');
    }
    expect.soft(confirmationLink).toBeDefined();
    clock.advance({ ms: 7 * 86_400_000 });
    const third = await runEdition();
    expect(third.campaigns).toHaveLength(1);
    expect(messages.has('guest@digest.test')).toBe(false);
    clock.advance({ ms: 7 * 86_400_000 });
    expect((await runEdition()).run.status).toBe('skipped_empty');

    const [venue] = await db
        .insert(users)
        .values({ email: 'venue@digest.test', displayName: 'Venue' })
        .returning();
    if (!venue) throw new Error('Missing venue owner');
    await db.insert(userRole).values({ userId: venue.id, role: 'VENUE_OWNER' });
    await db.insert(newsletterSubscribers).values([
        { email: venue.email, userId: venue.id, locale: 'en', status: 'active' },
        { email: 'second-br@digest.test', locale: 'pt', status: 'active' }
    ]);
    clock.advance({ ms: 7 * 86_400_000 });

    const partial = await runEdition('hard-error');

    expect(partial.run.status).toBe('failed');
    expect(
        partial.attempts.map((id) => partial.campaigns.find((row) => row.id === id)?.localeFilter)
    ).toEqual(['en', 'en', 'en', 'pt']);
    const failed = partial.campaigns.find(({ status }) => status === 'cancelled');
    expect(failed?.status).toBe('cancelled');
    expect(partial.run.warnings).toContain(`segment_dispatch_failed:en:${failed?.segmentKey}`);
    expect(partial.recipients).toHaveLength(3);
    expect(new Set(partial.recipients).size).toBe(3);
    expect(queue.addBulk).toHaveBeenCalledTimes(3);
    expect
        .soft(
            (
                await db
                    .select()
                    .from(newsletterSchedules)
                    .where(eq(newsletterSchedules.id, WHATS_NEW_SCHEDULE_ID))
            )[0]?.editionsSent
        )
        .toBe(4);
    await expectSegmentedRunDetail({
        actor: host,
        port,
        worker,
        runId: partial.run.id,
        campaigns: partial.campaigns
    });
    clock.advance({ ms: 7 * 86_400_000 });
    expect((await runEdition()).run.status).toBe('sent');
    expect([...messages.keys()]).toEqual([host.email]);
    expect(messages.get(host.email)?.htmlContent).toContain('Host EN');
    expect(messages.get(host.email)?.htmlContent).not.toMatch(/Tourist EN|Venue EN/);
    clock.advance({ ms: 7 * 86_400_000 });
    expect((await runEdition()).run.status).toBe('skipped_empty');
});
