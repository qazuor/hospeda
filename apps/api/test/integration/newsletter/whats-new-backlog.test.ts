import {
    eq,
    getDb,
    NewsletterScheduleTickModel,
    newsletterCampaigns,
    newsletterSchedules,
    newsletterSubscribers,
    SYSTEM_USER_ID,
    users,
    WHATS_NEW_SCHEDULE_ID
} from '@repo/db';
import type { WhatsNewEntry } from '@repo/schemas';
import { PermissionEnum, ResolvedNewsletterContentSchema, ServiceErrorCode } from '@repo/schemas';
import {
    createSystemActor,
    executeTick,
    NewsletterCampaignService,
    NewsletterScheduleService,
    resolveCampaignPreview
} from '@repo/service-core';
import { createAdjustableClock } from '@repo/test-clock';
import { Hono } from 'hono';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { whatsNewNewsletter } from '../../../../../packages/seed/src/data/required/whats-new-newsletter';
import { seedWhatsNewNewsletter } from '../../../../../packages/seed/src/required/whatsNewNewsletter.seed';
import { adminTestSendCampaignRoute } from '../../../src/routes/newsletter/admin/campaign-actions';
import { adminResolvePreviewCampaignRoute } from '../../../src/routes/newsletter/admin/campaigns';
import { createWhatsNewSource } from '../../../src/services/newsletter/whats-new-source';
import type { AppBindings } from '../../../src/types';
import { testDb } from '../../e2e/setup/test-database';

beforeAll(() => testDb.setup());
afterAll(() => testDb.teardown());

it('drains published backlog by locale, including entries resolved by a later deployment', async () => {
    const db = getDb();
    const slot = new Date('2026-12-10T13:00:00Z');
    const activatedAt = new Date(+slot - 60_000);
    const clock = createAdjustableClock({ start: activatedAt });
    const actor = createSystemActor({
        jobId: 'backlog-fixture',
        permissions: [
            PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE,
            PermissionEnum.NEWSLETTER_CAMPAIGN_SEND
        ]
    });
    await db
        .insert(users)
        .values({ id: SYSTEM_USER_ID, email: 'system@backlog.test', displayName: 'System' });
    await seedWhatsNewNewsletter();
    const schedules = new NewsletterScheduleService({}, { now: clock.now });
    expect(
        (await schedules.activate(actor, { scheduleId: WHATS_NEW_SCHEDULE_ID })).error
    ).toBeUndefined();
    await db.insert(newsletterSubscribers).values([
        { email: 'es@backlog.test', locale: 'es', status: 'active' },
        { email: 'pt@backlog.test', locale: 'pt', status: 'active' }
    ]);
    const entry = ({
        id,
        publishedAt
    }: Pick<WhatsNewEntry, 'id' | 'publishedAt'>): WhatsNewEntry => ({
        id,
        publishedAt,
        highlight: false,
        section: 'traveler',
        title: { es: id },
        body: { es: 'Details' }
    });
    const normal = Array.from({ length: 51 }, (_, index) =>
        entry({ id: `entry-${index}`, publishedAt: new Date(+slot - index * 1000).toISOString() })
    );
    const old = entry({
        id: 'pre-activation',
        publishedAt: new Date(+activatedAt - 8 * 24 * 60 * 60 * 1000).toISOString()
    });
    const deliveryService = {
        enqueueBatches: vi.fn(async () => ({ data: { jobsEnqueued: 1 } })),
        sendTestEmailFromContent: vi.fn(async () => ({ data: { sentTo: 'test@backlog.test' } })),
        sendTestEmail: vi.fn(),
        bulkSkipPending: vi.fn(),
        processBatch: vi.fn()
    };
    const tick = async ({ first }: { readonly first: boolean }) => {
        const port = createWhatsNewSource({
            entries: [
                ...normal,
                old,
                entry({
                    id: 'promotion-lag',
                    publishedAt: first ? 'on-promotion' : activatedAt.toISOString()
                })
            ]
        });
        const now = clock.now();
        const result = await executeTick({
            now,
            tickRunId: crypto.randomUUID(),
            shouldStop: () => false,
            deps: {
                port,
                deliveryService,
                createCampaignService: ({ port, now }) => {
                    const service = new NewsletterCampaignService(
                        {},
                        { dynamicSourcePort: port, now: () => now, deliveryService }
                    );
                    return {
                        send: async (...args) => {
                            if (first) {
                                const [campaign] = await db
                                    .select()
                                    .from(newsletterCampaigns)
                                    .where(eq(newsletterCampaigns.id, args[1].id));
                                if (campaign?.localeFilter === 'pt')
                                    return {
                                        error: {
                                            code: ServiceErrorCode.INTERNAL_ERROR,
                                            message: 'Hard failure before handoff'
                                        }
                                    };
                            }
                            return service.send(...args);
                        }
                    };
                }
            }
        });
        return { result, port };
    };
    const sent = async () =>
        (
            await db
                .select()
                .from(newsletterCampaigns)
                .where(eq(newsletterCampaigns.scheduleId, WHATS_NEW_SCHEDULE_ID))
        )
            .filter(({ enqueuedAt }) => enqueuedAt !== null)
            .sort((a, b) => +a.createdAt - +b.createdAt)
            .map((campaign) => {
                const block = ResolvedNewsletterContentSchema.parse(campaign.resolvedBodyJson)
                    .blocks[0];
                return {
                    campaign,
                    names: block?.itemIds.map((id) => block.cards[id]?.es?.name) ?? []
                };
            });

    clock.advance({ ms: 60_000 });
    using history = vi.spyOn(NewsletterScheduleTickModel.prototype, 'findAcknowledgedWhatsNewIds');
    const first = await tick({ first: true });
    expect(first.result.failed).toBe(1);
    expect.soft(history.mock.calls.map(([{ locale }]) => locale).sort()).toEqual(['es', 'pt']);
    const [edition] = await sent();
    if (!edition) throw new Error('Expected first Spanish edition');
    expect(edition.names).toEqual(normal.slice(0, 50).map(({ id }) => id));
    const { campaign } = edition;
    const preview = await resolveCampaignPreview({
        actor,
        id: campaign.id,
        port: first.port,
        now: clock.now(),
        renderNewsletterEmailFn: async () => ({
            bodyHtml: 'Preview',
            segments: [],
            unresolvedBlockKeys: []
        }),
        renderTiptapEmailFn: () => 'Preview'
    }).catch((error: unknown) => error);
    const frozen = ResolvedNewsletterContentSchema.parse(campaign.resolvedBodyJson);
    const onlyId = frozen.blocks[0]?.itemIds[0];
    if (!onlyId) throw new Error('Expected an acknowledged catalog item');
    const subset = {
        scheduleId: WHATS_NEW_SCHEDULE_ID,
        locale: 'es' as const,
        candidateIds: [onlyId]
    };
    expect
        .soft(await new NewsletterScheduleTickModel().findAcknowledgedWhatsNewIds(subset))
        .toEqual([onlyId]);
    expect
        .soft(preview)
        .toMatchObject({ html: 'Preview', blocks: [{ itemIds: frozen.blocks[0]?.itemIds }] });
    const service = new NewsletterCampaignService(
        {},
        { dynamicSourcePort: first.port, deliveryService }
    );
    expect
        .soft(await service.testSend(actor, { id: campaign.id, toEmail: 'test@backlog.test' }))
        .toMatchObject({ data: { sentTo: 'test@backlog.test' } });
    expect
        .soft(deliveryService.sendTestEmailFromContent)
        .toHaveBeenCalledWith(expect.objectContaining({ resolvedBodyJson: frozen }));

    const [cancelled] = await db
        .select()
        .from(newsletterCampaigns)
        .where(eq(newsletterCampaigns.localeFilter, 'pt'));
    expect(cancelled).toMatchObject({ status: 'cancelled', resolvedBodyJson: null });
    if (!cancelled) throw new Error('Expected the failed Portuguese draft');
    const app = new Hono<AppBindings>();
    app.use('*', async (ctx, next) => {
        ctx.set('actor', {
            id: crypto.randomUUID(),
            emailVerified: true,
            roles: [],
            permissions: [...actor.permissions, PermissionEnum.ACCESS_PANEL_ADMIN]
        });
        await next();
    });
    app.route('/', adminResolvePreviewCampaignRoute);
    app.route('/', adminTestSendCampaignRoute);
    for (const action of ['resolve-preview', 'test-send']) {
        const response = await app.request(`/campaigns/${cancelled.id}/${action}`, {
            method: 'POST',
            headers: { 'user-agent': 'vitest', 'content-type': 'application/json' },
            ...(action === 'test-send'
                ? { body: JSON.stringify({ toEmail: 'test@backlog.test' }) }
                : {})
        });
        expect.soft(response.status, action).toBe(409);
        expect
            .soft(await response.json(), action)
            .toMatchObject({ error: { code: 'RUN_CAMPAIGN_NOT_FROZEN' } });
    }

    const week = 7 * 86_400_000;
    clock.advance({ ms: week });
    await tick({ first: false });
    const spanishWeekTwo = (await sent()).filter(
        ({ campaign }) => campaign.localeFilter === 'es'
    )[1];
    expect.soft(spanishWeekTwo?.names).toEqual(['entry-50', 'promotion-lag']);
    clock.advance({ ms: week });
    await tick({ first: false });
    clock.advance({ ms: week });
    expect((await tick({ first: false })).result).toMatchObject({ skipped: 1, failed: 0 });

    const editions = await sent();
    const namesIn = (locale: string) =>
        editions
            .filter(({ campaign }) => campaign.localeFilter === locale)
            .flatMap(({ names }) => names);
    const expected = [...normal.map(({ id }) => id), 'promotion-lag'];
    expect.soft(namesIn('es')).toEqual(expected);
    expect.soft(namesIn('pt')).toEqual(expected);
    expect
        .soft(
            editions
                .filter(({ campaign }) => campaign.localeFilter === 'es')
                .map(({ names }) => names.length)
        )
        .toEqual([50, 2]);
    expect
        .soft(
            editions
                .filter(({ campaign }) => campaign.localeFilter === 'pt')
                .map(({ names }) => names.length)
        )
        .toEqual([50, 2]);
    const [schedule] = await db
        .select()
        .from(newsletterSchedules)
        .where(eq(newsletterSchedules.id, WHATS_NEW_SCHEDULE_ID));
    expect.soft(schedule?.editionsSent).toBe(3);
});

it('inherits omitted segmentation and rejects What’s New when the effective segment is null', async () => {
    const [author] = await getDb()
        .insert(users)
        .values({
            email: 'editor@backlog.test',
            displayName: 'Editor'
        })
        .returning();
    if (!author) throw new Error('Expected template author');
    const actor = {
        id: author.id,
        roles: [],
        permissions: [PermissionEnum.NEWSLETTER_SCHEDULE_WRITE]
    };
    const service = new NewsletterScheduleService();
    const { segmentBy: _segmentBy, ...version } = whatsNewNewsletter.input.version;
    if (!version.sendMode) throw new Error('Expected seeded send mode');
    const edit = {
        ...version,
        sendMode: version.sendMode,
        bodies: version.bodies.map((body) => ({ ...body, subject: 'Edited seeded subject' }))
    };
    const segmented = await service.create(actor, whatsNewNewsletter.input);
    const unsegmented = await service.create(actor, {
        ...whatsNewNewsletter.input,
        version: {
            ...edit,
            blocks: [],
            bodies: edit.bodies.map((body) => ({
                ...body,
                bodyJson: {
                    ...body.bodyJson,
                    content: body.bodyJson.content.filter(({ type }) => type !== 'dynamicBlock')
                }
            }))
        }
    });
    if (!segmented.data || !unsegmented.data) throw new Error('Expected both templates');
    const seededInput = {
        scheduleId: segmented.data.schedule.id,
        expectedVersionId: segmented.data.version.id
    };

    expect
        .soft(
            await service.createVersion(actor, {
                ...seededInput,
                version: { ...edit, segmentBy: null }
            })
        )
        .toMatchObject({ error: { code: ServiceErrorCode.VALIDATION_ERROR } });
    expect
        .soft(await service.createVersion(actor, { ...seededInput, version: edit }))
        .toMatchObject({
            data: {
                version: { segmentBy: 'roles' },
                bodies: expect.arrayContaining([
                    expect.objectContaining({ subject: 'Edited seeded subject' })
                ])
            }
        });
    expect
        .soft(
            await service.createVersion(actor, {
                scheduleId: unsegmented.data.schedule.id,
                expectedVersionId: unsegmented.data.version.id,
                version: edit
            })
        )
        .toMatchObject({
            error: {
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: 'What’s New blocks require role segmentation'
            }
        });
});
