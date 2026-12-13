import type { InsertNewsletterSchedule } from '@repo/db';
import {
    eq,
    inArray,
    newsletterCampaigns,
    newsletterScheduleRunItems,
    newsletterScheduleRuns,
    newsletterSchedules,
    newsletterSubscribers
} from '@repo/db';
import {
    DynamicBlockConfigSchema,
    NewsletterScheduleSendModeEnum,
    NewsletterSoftCapPolicyEnum
} from '@repo/schemas';
import { vi } from 'vitest';
import type { RenderNewsletterEmailFn } from '../../../src/services/newsletter/dynamic/render-campaign-content.js';
import { NewsletterCampaignService } from '../../../src/services/newsletter/newsletter-campaign.service.js';
import {
    insertSchedule,
    writeSchedule,
    writeVersion
} from '../../../src/services/newsletter/schedule/newsletter-schedule.repository.js';
import type { ScheduleTickDeps } from '../../../src/services/newsletter/schedule/schedule-tick.service.js';
import { dynamicConfig, frozenCards } from '../../services/newsletter/dynamic/content.fixtures.js';
import { getServiceTestDb } from './helpers.js';
import { fixtureContentTypes, fixturePreferences } from './newsletter-audience.fixtures.js';

const audienceIds = new Set<string>();

/** Fixed slot: Tuesday, 08:00 in Buenos Aires. */
export const slotAt = new Date('2026-12-01T11:00:00Z');

/** Pause a tick at a deterministic asynchronous boundary. */
export function latch() {
    let resolve = () => {};
    const promise = new Promise<void>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

/** Deterministic render dependency exposing locale, ordering and block visibility in HTML. */
export const renderNewsletterEmailFn: RenderNewsletterEmailFn = async ({
    locale,
    resolvedBlocks
}) => ({
    bodyHtml: `<main lang="${locale}">${
        resolvedBlocks
            ?.filter(({ hidden }) => !hidden)
            .flatMap(({ itemIds, cards }) =>
                itemIds.map((id) => `<p>${id}:${cards[id]?.[locale]?.name}</p>`)
            )
            .join('') ?? ''
    }</main>`,
    segments: [],
    unresolvedBlockKeys: []
});

/** Static renderer for fixtures without dynamic blocks. */
export const renderTiptapEmailFn = () => '<p>Static edition</p>';

/** Create an activated schedule with a version and localized bodies. */
export async function scheduleFixture({
    creatorId,
    locales = ['es'],
    dynamic = false,
    patch = {},
    softCapPolicy = 'ignore',
    segmentBy,
    blocks: customBlocks
}: {
    readonly creatorId: string;
    readonly locales?: readonly ('es' | 'en' | 'pt')[];
    readonly dynamic?: boolean;
    readonly patch?: Partial<InsertNewsletterSchedule>;
    readonly softCapPolicy?: 'ignore' | 'respect';
    readonly segmentBy?: 'roles';
    readonly blocks?: readonly ReturnType<typeof DynamicBlockConfigSchema.parse>[];
}) {
    const blocks = customBlocks
        ? [...customBlocks]
        : dynamic
          ? [
                DynamicBlockConfigSchema.parse({
                    ...dynamicConfig,
                    count: 2,
                    minItems: 2,
                    excludeRecentEditions: 1,
                    fillWithRepeats: true
                }),
                DynamicBlockConfigSchema.parse({
                    ...dynamicConfig,
                    blockKey: 'hidden-block',
                    minItems: 1,
                    ifBelowMin: 'hide_block'
                })
            ]
          : [];
    return writeSchedule({
        ctx: {},
        write: async (tx) => {
            const row = await insertSchedule({
                tx,
                values: {
                    name: 'Recurring test',
                    frequency: 'daily',
                    timeOfDayMinutes: 480,
                    createdBy: creatorId,
                    nextSlotAt: slotAt,
                    nextActionAt: slotAt,
                    activatedAt: new Date(slotAt.getTime() - 86_400_000),
                    ...patch
                }
            });
            const result = await writeVersion({
                tx,
                scheduleId: row.id,
                versionNumber: 1,
                createdBy: creatorId,
                input: {
                    sendMode: NewsletterScheduleSendModeEnum.AUTO,
                    catchUpWindowHours: 3,
                    softCapPolicy:
                        softCapPolicy === 'respect'
                            ? NewsletterSoftCapPolicyEnum.RESPECT
                            : NewsletterSoftCapPolicyEnum.IGNORE,
                    contentType: fixtureContentTypes.schedule,
                    enabledLocales: [...locales],
                    segmentBy,
                    blocks,
                    bodies: locales.map((locale) => ({
                        locale,
                        subject: `Edition ${locale}`,
                        publicName: 'Recurring edition',
                        bodyJson: {
                            type: 'doc',
                            content: [
                                { type: 'paragraph', content: [{ type: 'text', text: 'Intro' }] },
                                ...blocks.map((block) => ({
                                    type: 'dynamicBlock',
                                    attrs: {
                                        blockKey: block.blockKey,
                                        config: JSON.stringify(block)
                                    }
                                }))
                            ]
                        }
                    }))
                }
            });
            const [schedule] = await tx
                .update(newsletterSchedules)
                .set({ state: patch.state ?? 'active' })
                .where(eq(newsletterSchedules.id, row.id))
                .returning();
            if (!schedule) throw new Error('Missing schedule');
            return { ...result, schedule };
        }
    });
}

/** Seed subscribers grouped by locale so deliveries can be compared by subscriber ID. */
export async function audience({
    es = 1,
    en = 0,
    pt = 0
}: {
    readonly es?: number;
    readonly en?: number;
    readonly pt?: number;
} = {}) {
    const locales = { es, en, pt };
    const subscribers = await getServiceTestDb()
        .insert(newsletterSubscribers)
        .values(
            Object.entries(locales).flatMap(([locale, count]) =>
                Array.from({ length: count }, () => ({
                    email: `${crypto.randomUUID()}@schedule.test`,
                    status: 'active' as const,
                    channel: 'email' as const,
                    locale,
                    preferences: fixturePreferences({ contentType: fixtureContentTypes.schedule })
                }))
            )
        )
        .returning();
    for (const { id } of subscribers) audienceIds.add(id);
    return subscribers;
}

/** Remove only subscribers seeded by this fixture for the case that just finished. */
export async function cleanupAudience() {
    if (audienceIds.size === 0) return;
    await getServiceTestDb()
        .delete(newsletterSubscribers)
        .where(inArray(newsletterSubscribers.id, [...audienceIds]));
    audienceIds.clear();
}

/** Real campaign service with a fake listing port and acknowledged queue handoff. */
export function tickDeps({
    ids = [],
    gate,
    weeklyCap
}: {
    readonly ids?: readonly string[];
    readonly gate?: () => Promise<void>;
    readonly weeklyCap?: number;
} = {}) {
    const enqueueBatches = vi
        .fn<ScheduleTickDeps['deliveryService']['enqueueBatches']>()
        .mockResolvedValue({ data: { jobsEnqueued: 1 } });
    const deps: ScheduleTickDeps = {
        deliveryService: { enqueueBatches },
        port: {
            fetchCandidates: async ({ block }) => {
                await gate?.();
                return block.blockKey === 'hidden-block' ? [] : ids;
            },
            revalidate: async ({ ids }) => ({ validIds: ids, dropped: [] }),
            loadCards: async ({ ids }) => new Map(ids.map((id) => [id, frozenCards]))
        },
        createCampaignService: ({ port, now }) =>
            new NewsletterCampaignService(
                {},
                {
                    now: () => now,
                    weeklyCap,
                    dynamicSourcePort: port,
                    deliveryService: {
                        enqueueBatches,
                        sendTestEmail: vi.fn(),
                        sendTestEmailFromContent: vi.fn(),
                        bulkSkipPending: vi.fn()
                    }
                }
            )
    };
    return { deps, enqueueBatches };
}

/** Build a live tick with a deterministic clock and separately observable queue dependency. */
export function tick({
    now = slotAt,
    ...options
}: Partial<Parameters<typeof tickDeps>[0]> & { readonly now?: Date } = {}) {
    const { deps, enqueueBatches } = tickDeps(options);
    return { enqueueBatches, input: { now, tickRunId: crypto.randomUUID(), deps } };
}

/** Assert against durable rows, with no mocked model or transaction. */
export async function saved({ scheduleId }: { readonly scheduleId: string }) {
    const db = getServiceTestDb();
    const [schedule] = await db
        .select()
        .from(newsletterSchedules)
        .where(eq(newsletterSchedules.id, scheduleId));
    const runs = await db
        .select()
        .from(newsletterScheduleRuns)
        .where(eq(newsletterScheduleRuns.scheduleId, scheduleId))
        .orderBy(newsletterScheduleRuns.slotAt);
    const campaigns = await db
        .select()
        .from(newsletterCampaigns)
        .where(eq(newsletterCampaigns.scheduleId, scheduleId))
        .orderBy(newsletterCampaigns.localeFilter);
    const items = await db
        .select({
            runId: newsletterScheduleRunItems.runId,
            entityId: newsletterScheduleRunItems.entityId,
            isRepeat: newsletterScheduleRunItems.isRepeat
        })
        .from(newsletterScheduleRunItems)
        .innerJoin(
            newsletterScheduleRuns,
            eq(newsletterScheduleRuns.id, newsletterScheduleRunItems.runId)
        )
        .where(eq(newsletterScheduleRuns.scheduleId, scheduleId))
        .orderBy(newsletterScheduleRunItems.position);
    return { schedule, runs, campaigns, items };
}
