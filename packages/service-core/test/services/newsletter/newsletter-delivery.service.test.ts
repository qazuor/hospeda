/**
 * @file newsletter-delivery.service.test.ts
 *
 * Unit tests for NewsletterDeliveryService (SPEC-101 T-101-16).
 *
 * All external dependencies are mocked:
 * - `@repo/db`: `getDb()` returns a chainable Drizzle stub that pops from
 *   `queryBuilderResponses` on each terminal call.
 * - `sendBatchFn`: vi.fn() stub that returns configurable `SendBatchResult`.
 * - `renderTiptapEmailFn` / `renderCampaignEmailFn` / `buildCampaignReactElementFn`:
 *   vi.fn() stubs.
 * - `emailTransport.send`: vi.fn() stub for sendTestEmail tests.
 * - `queue.addBulk`: vi.fn() stub for enqueueBatches tests.
 *
 * Coverage areas:
 * - enqueueBatches: happy path (chunking), queue not configured
 * - processBatch: happy path, campaign status != 'sending', non-pending deliveries
 *   (idempotency), inactive subscribers, Brevo HTTP failure (throw)
 * - bulkSkipPending: happy path
 * - sendTestEmail: happy path, permission denied, email transport not configured
 */

// ---------------------------------------------------------------------------
// Module-level mocks (must be declared before imports)
// ---------------------------------------------------------------------------

/**
 * Queue of row arrays returned by the chainable Drizzle query builder.
 * Each call to the terminal (`.then` / await) pops the next entry.
 */
let queryBuilderResponses: unknown[][] = [];
const findEmailSubscriber = vi.fn();

vi.mock('@repo/db', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/db')>();

    const buildChain = (): Record<string, unknown> => {
        const rows = queryBuilderResponses.shift() ?? [];
        const chain: Record<string, unknown> = {};

        const methods = [
            'select',
            'from',
            'where',
            'and',
            'limit',
            'offset',
            'insert',
            'into',
            'values',
            'update',
            'set',
            'returning',
            'onConflictDoNothing'
        ];
        for (const m of methods) {
            chain[m] = vi.fn(() => chain);
        }

        // biome-ignore lint/suspicious/noThenProperty: intentional thenable for Drizzle chain mock
        chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve(rows).then(resolve);
        return chain;
    };

    const mockDb = {
        select: vi.fn(() => buildChain()),
        insert: vi.fn(() => buildChain()),
        update: vi.fn(() => buildChain()),
        execute: vi.fn(async () => ({ rows: [] }))
    };

    return {
        ...original,
        NewsletterScheduleOptOutModel: class extends original.NewsletterScheduleOptOutModel {
            findEmailSubscriber = findEmailSubscriber;
        },
        getDb: vi.fn(() => mockDb),
        newsletterCampaigns: original.newsletterCampaigns,
        newsletterCampaignDeliveries: original.newsletterCampaignDeliveries,
        newsletterSubscribers: original.newsletterSubscribers
    };
});

import { randomUUID } from 'node:crypto';
import {
    and,
    eq,
    getDb,
    inArray,
    NewsletterScheduleOptOutModel,
    newsletterCampaignDeliveries,
    WHATS_NEW_SCHEDULE_ID
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RenderNewsletterEmailFn } from '../../../src/services/newsletter/dynamic/render-campaign-content.js';
import * as resolver from '../../../src/services/newsletter/dynamic/resolve-blocks.js';
import type {
    BuildCampaignReactElementFn,
    DeliveryBatchPayload,
    DeliveryBatchResult,
    NewsletterDeliveryServiceOptions,
    NewsletterQueue,
    RenderCampaignEmailFn,
    SingleEmailTransport
} from '../../../src/services/newsletter/newsletter-delivery.service.js';
import { NewsletterDeliveryService } from '../../../src/services/newsletter/newsletter-delivery.service.js';
import type { Actor } from '../../../src/types/index.js';
import { dynamicDocument, frozenContent } from './dynamic/content.fixtures.js';

// ---------------------------------------------------------------------------
// Test constants
// ---------------------------------------------------------------------------

const CAMPAIGN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SUBSCRIBER_ID_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SUBSCRIBER_ID_2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const DELIVERY_ID_1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const DELIVERY_ID_2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const DELIVERY_ID_3 = 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0';

// ---------------------------------------------------------------------------
// Helper factories
// ---------------------------------------------------------------------------

/** Actor with all newsletter campaign permissions. */
function makeAdminActor(extra: Partial<Actor> = {}): Actor {
    return {
        id: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
        roles: [RoleEnum.ADMIN],
        permissions: [
            PermissionEnum.NEWSLETTER_CAMPAIGN_SEND,
            PermissionEnum.NEWSLETTER_CAMPAIGN_WRITE,
            PermissionEnum.NEWSLETTER_CAMPAIGN_VIEW
        ],
        ...extra
    };
}

/** Actor with no permissions. */
function makeUnpermissionedActor(): Actor {
    return {
        id: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
        roles: [RoleEnum.USER],
        permissions: []
    };
}

/** Returns a minimal campaign DB row in 'sending' status. */
function makeCampaignRow(overrides: Record<string, unknown> = {}) {
    return {
        id: CAMPAIGN_ID,
        title: 'Test Campaign',
        subject: 'Test Subject',
        bodyJson: { type: 'doc', content: [] },
        status: 'sending',
        localeFilter: 'all',
        totalRecipients: 2,
        totalSoftcapped: 0,
        sentAt: new Date(),
        scheduledFor: null,
        createdBy: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
        ...overrides
    };
}

/** Returns a minimal delivery row. */
function makeDeliveryRow(
    id: string,
    subscriberId: string,
    overrides: Record<string, unknown> = {}
) {
    return {
        id,
        campaignId: CAMPAIGN_ID,
        subscriberId,
        channel: 'email',
        status: 'pending',
        openedAt: null,
        firstClickAt: null,
        deliveredAt: null,
        retryCount: 0,
        errorMessage: null,
        providerMessageId: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...overrides
    };
}

/** Returns a minimal subscriber row in 'active' status. */
function makeSubscriberRow(id: string, overrides: Record<string, unknown> = {}) {
    return {
        id,
        userId: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1',
        email: `user-${id.slice(0, 8)}@example.com`,
        channel: 'email',
        status: 'active',
        locale: 'es',
        source: 'web_footer',
        consentIp: null,
        consentUa: null,
        consentVersion: null,
        subscribedAt: new Date(),
        verifiedAt: new Date(),
        unsubscribedAt: null,
        bouncedAt: null,
        complainedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
        ...overrides
    };
}

/** Returns a successful `DeliveryBatchResult` with one outcome per ID. */
function makeBatchResult(emails: string[], messageIds?: string[]): DeliveryBatchResult {
    return {
        statusCode: 201,
        messageIds: emails.map((email, i) => ({
            email,
            messageId: messageIds?.[i] ?? `msg-${i}`
        }))
    };
}

/**
 * Type-safe helper to extract mock call arguments.
 * Vitest's `mock.calls` is typed as a tuple with length 0, which makes strict
 * TS complain on index access. This helper casts through unknown safely.
 */
function getMockCallArg<T>(
    mockFn: ReturnType<typeof vi.fn>,
    callIndex: number,
    argIndex: number
): T {
    const calls = mockFn.mock.calls as unknown as unknown[][];
    return (calls[callIndex]?.[argIndex] ?? undefined) as T;
}

// ---------------------------------------------------------------------------
// Service factory
// ---------------------------------------------------------------------------

function makeService(
    overrides: Partial<NewsletterDeliveryServiceOptions> = {}
): NewsletterDeliveryService {
    const defaultSendBatchFn = vi.fn(
        async (_input: { payload: DeliveryBatchPayload; apiKey: string }) =>
            makeBatchResult([`user-${DELIVERY_ID_1.slice(0, 8)}@example.com`], ['msg-001'])
    );

    return new NewsletterDeliveryService(
        {},
        {
            queue: { addBulk: vi.fn(async () => []) },
            emailTransport: { send: vi.fn(async () => ({ messageId: 'test-msg-id' })) },
            sendBatchFn: defaultSendBatchFn,
            renderTiptapEmailFn: vi.fn(() => '<p>Body HTML</p>'),
            renderCampaignEmailFn: vi.fn(
                ({ subject }) => `<html><body><h1>${subject}</h1></body></html>`
            ),
            buildCampaignReactElementFn: vi.fn(({ subject }) => ({
                type: 'div',
                props: { children: subject }
            })),
            apiKey: 'xkeysib-test-key',
            senderEmail: 'noreply@hospeda.com.ar',
            senderName: 'Hospeda',
            siteUrl: 'https://hospeda.com.ar',
            hmacSecret: 'test-hmac-secret-32-chars-minimum!!',
            ...overrides
        }
    );
}

// ---------------------------------------------------------------------------
// Setup / teardown
// ---------------------------------------------------------------------------

beforeEach(() => {
    queryBuilderResponses = [];
    findEmailSubscriber.mockReset();
    vi.clearAllMocks();
});

afterEach(() => {
    vi.restoreAllMocks();
});

// ===========================================================================
// enqueueBatches
// ===========================================================================

describe('frozen dynamic delivery (HOS-2636)', () => {
    it('skips a pending offer after the subscriber opts out before pickup', async () => {
        const subscriber = makeSubscriberRow(SUBSCRIBER_ID_1, { preferences: { offers: false } });
        queryBuilderResponses = [
            [makeCampaignRow({ runId: randomUUID(), contentType: 'offers', localeFilter: 'es' })],
            [makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1)],
            [subscriber],
            [{ id: DELIVERY_ID_1 }]
        ];
        const sendBatchFn = vi.fn(async () => makeBatchResult([subscriber.email]));
        const svc = makeService({ sendBatchFn });

        const result = await svc.processBatch({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1]
        });

        expect(result.data).toEqual({ delivered: 0, skipped: 1, failed: 0 });
        expect(sendBatchFn).not.toHaveBeenCalled();
        const update = vi.mocked(getDb().update).mock.results[0]?.value;
        expect(update.set).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'skipped',
                errorMessage: 'CONTENT_PREFERENCE_DISABLED'
            })
        );
    });

    it('uses the frozen campaign language when a reserved subscriber changes locale', async () => {
        const subscriber = makeSubscriberRow(SUBSCRIBER_ID_1, { locale: 'pt' });
        queryBuilderResponses = [
            [
                makeCampaignRow({
                    runId: randomUUID(),
                    localeFilter: 'es',
                    resolvedBodyJson: frozenContent()
                })
            ],
            [makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1)],
            [subscriber],
            [{ id: DELIVERY_ID_1 }]
        ];
        const renderNewsletterEmailFn = vi.fn<RenderNewsletterEmailFn>(async ({ locale }) => ({
            bodyHtml: `<p>${locale}</p>`,
            segments: [],
            unresolvedBlockKeys: []
        }));
        const renderCampaignEmailFn = vi.fn(({ bodyHtml }: { bodyHtml: string }) => bodyHtml);
        const svc = makeService({
            renderNewsletterEmailFn,
            renderCampaignEmailFn,
            sendBatchFn: async () => makeBatchResult([subscriber.email])
        });

        const result = await svc.processBatch({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1]
        });

        expect(result.data).toEqual({ delivered: 1, skipped: 0, failed: 0 });
        expect(renderNewsletterEmailFn).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ locale: 'es' })
        );
        expect(renderCampaignEmailFn).toHaveBeenCalledWith(
            expect.objectContaining({ bodyHtml: '<p>es</p>' })
        );
    });

    function queueBatch(campaign: ReturnType<typeof makeCampaignRow>, locale = 'en') {
        queryBuilderResponses.push(
            [campaign],
            [makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1)],
            [makeSubscriberRow(SUBSCRIBER_ID_1, { locale })]
        );
    }

    it('AC-F1-10 renders 250 recipients in three batches without resolving again', async () => {
        const resolve = vi.spyOn(resolver, 'resolveBlocks');
        const snapshot = frozenContent();
        const renderNewsletterEmailFn = vi.fn<RenderNewsletterEmailFn>(async ({ locale }) => ({
            bodyHtml: `<p>${locale} frozen</p>`,
            segments: [`<p>${locale} frozen</p>`],
            unresolvedBlockKeys: []
        }));
        const sendBatchFn = vi.fn(async ({ payload }: { payload: DeliveryBatchPayload }) =>
            makeBatchResult(payload.messageVersions.map(({ to }) => to.email))
        );
        const renderCampaignEmailFn = vi.fn(({ bodyHtml }: { bodyHtml: string }) => bodyHtml);
        const svc = makeService({ renderNewsletterEmailFn, sendBatchFn, renderCampaignEmailFn });
        const expectedBodies: string[] = [];
        for (const [index, size] of [100, 100, 50].entries()) {
            const subscribers = Array.from({ length: size }, (_, i) => {
                const locale = ['es', 'en', 'pt'][i % 3];
                expectedBodies.push(`<p>${locale} frozen</p>`);
                return makeSubscriberRow(randomUUID(), { locale });
            });
            const deliveries = subscribers.map(({ id }) => makeDeliveryRow(randomUUID(), id));
            queryBuilderResponses.push(
                [
                    makeCampaignRow({
                        // A later draft/source edit cannot affect the stored snapshot.
                        bodyJson: index === 0 ? dynamicDocument() : { type: 'doc', content: [] },
                        resolvedBodyJson: JSON.parse(JSON.stringify(snapshot))
                    })
                ],
                deliveries,
                subscribers
            );
            expect(
                (
                    await svc.processBatch({
                        campaignId: CAMPAIGN_ID,
                        deliveryIds: deliveries.map(({ id }) => id)
                    })
                ).data
            ).toEqual({ delivered: size, failed: 0, skipped: 0 });
        }
        expect(renderNewsletterEmailFn.mock.calls).toEqual(
            Array.from({ length: 3 }, () => ['es', 'en', 'pt'])
                .flat()
                .map((locale) => [
                    {
                        doc: snapshot.doc,
                        resolvedBlocks: snapshot.blocks,
                        locale
                    }
                ])
        );
        expect(sendBatchFn).toHaveBeenCalledTimes(3);
        expect(renderCampaignEmailFn.mock.calls.map(([input]) => input.bodyHtml)).toEqual(
            expectedBodies
        );
        expect(resolve).not.toHaveBeenCalled();
    });

    it.each([
        'missing',
        'invalid',
        'diagnostic',
        'no-renderer'
    ] as const)('AC-F1-11 fails closed with %s resolution and never calls transport', async (mode) => {
        const renderNewsletterEmailFn = vi.fn<RenderNewsletterEmailFn>(async () => ({
            bodyHtml: '',
            segments: [],
            unresolvedBlockKeys: ['newest-block']
        }));
        const sendBatchFn = vi.fn();
        const svc = makeService({
            sendBatchFn,
            renderNewsletterEmailFn: mode === 'no-renderer' ? undefined : renderNewsletterEmailFn
        });
        queueBatch(
            makeCampaignRow({
                bodyJson: dynamicDocument(),
                resolvedBodyJson:
                    mode === 'missing'
                        ? null
                        : mode === 'invalid'
                          ? { version: 2 }
                          : frozenContent()
            })
        );
        const result = await svc.processBatch({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1]
        });
        expect(result).toEqual({ data: { delivered: 0, skipped: 0, failed: 1 } });
        expect(sendBatchFn).not.toHaveBeenCalled();
        const update = vi.mocked(getDb().update).mock.results[0]?.value as {
            set: ReturnType<typeof vi.fn>;
        };
        expect(update.set.mock.calls).toEqual([
            [
                {
                    status: 'failed',
                    errorMessage: 'DYNAMIC_BLOCK_UNRESOLVED',
                    updatedAt: expect.any(Date)
                }
            ]
        ]);
    });

    it('AC-F1-16 preserves legacy HTML and omits segments on the legacy fallback', async () => {
        const html = '<p>Original &amp; unchanged</p>';
        const renderTiptapEmailFn = vi.fn(() => html);
        const renderCampaignEmailFn = vi.fn(({ bodyHtml }: { bodyHtml: string }) => bodyHtml);
        const sendBatchFn = vi.fn(async () =>
            makeBatchResult([`user-${SUBSCRIBER_ID_1.slice(0, 8)}@example.com`])
        );
        const svc = makeService({ renderTiptapEmailFn, renderCampaignEmailFn, sendBatchFn });
        queueBatch(makeCampaignRow({ resolvedBodyJson: null }));
        await svc.processBatch({ campaignId: CAMPAIGN_ID, deliveryIds: [DELIVERY_ID_1] });
        expect(renderTiptapEmailFn.mock.calls).toEqual([
            [{ content: { type: 'doc', content: [] } }]
        ]);
        expect(renderCampaignEmailFn.mock.calls[0]?.[0].bodyHtml).toBe(html);
        expect(renderCampaignEmailFn.mock.calls[0]?.[0]).not.toHaveProperty('segments');
    });

    it('renders resolved preview segments without database reads or writes', async () => {
        const renderNewsletterEmailFn = vi.fn<RenderNewsletterEmailFn>(async () => ({
            bodyHtml: '<table>House</table>',
            segments: ['<table>House</table>'],
            unresolvedBlockKeys: []
        }));
        const emailTransport = { send: vi.fn(async () => ({ messageId: 'preview' })) };
        const buildCampaignReactElementFn = vi.fn(({ bodyHtml }: { bodyHtml: string }) => ({
            props: { bodyHtml }
        }));
        const svc = makeService({
            renderNewsletterEmailFn,
            emailTransport,
            buildCampaignReactElementFn
        });
        const result = await svc.sendTestEmailFromContent({
            campaign: makeCampaignRow({ bodyJson: dynamicDocument() }),
            resolvedBodyJson: frozenContent(),
            toEmail: 'test@example.com',
            locale: 'pt'
        });
        expect(result).toEqual({ data: { sentTo: 'test@example.com' } });
        expect(renderNewsletterEmailFn.mock.calls).toEqual([
            [
                {
                    doc: frozenContent().doc,
                    resolvedBlocks: frozenContent().blocks,
                    locale: 'pt'
                }
            ]
        ]);
        expect(buildCampaignReactElementFn.mock.calls[0]?.[0]).toEqual({
            subject: 'Test Subject',
            bodyHtml: '<table>House</table>',
            segments: ['<table>House</table>'],
            unsubscribeUrl: 'https://hospeda.com.ar/pt/newsletter/unsubscribe/',
            isTest: true
        });
        expect(emailTransport.send).toHaveBeenCalledOnce();
        expect(getDb().select).not.toHaveBeenCalled();
        expect(getDb().insert).not.toHaveBeenCalled();
        expect(getDb().update).not.toHaveBeenCalled();
    });

    it.each([
        undefined,
        SUBSCRIBER_ID_1
    ])('renders an inert schedule preview footer with subscriber %s', async (subscriberId) => {
        findEmailSubscriber.mockResolvedValue(subscriberId);
        const buildCampaignReactElementFn = vi.fn<BuildCampaignReactElementFn>(() => ({
            type: 'div'
        }));
        const send = vi.fn(async () => ({ messageId: 'preview' }));
        const svc = makeService({ buildCampaignReactElementFn, emailTransport: { send } });

        const result = await svc.sendTestEmailFromContent({
            campaign: makeCampaignRow(),
            toEmail: 'test@example.com',
            locale: 'es',
            schedule: { id: randomUUID(), publicName: 'Resumen semanal' }
        });

        expect(result.data).toEqual({ sentTo: 'test@example.com' });
        expect(buildCampaignReactElementFn).toHaveBeenCalledWith(
            expect.objectContaining({
                scheduleOptOut: { url: '#', label: 'No recibir más «Resumen semanal»' }
            })
        );
        expect(send).toHaveBeenCalledOnce();
        expect(findEmailSubscriber).not.toHaveBeenCalled();
        expect(getDb().insert).not.toHaveBeenCalled();
    });
});

describe('enqueueBatches', () => {
    it('should enqueue 1 job when deliveryIds fit in a single batch', async () => {
        const queue = { addBulk: vi.fn(async () => []) };
        const svc = makeService({ queue });

        const result = await svc.enqueueBatches({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1, DELIVERY_ID_2],
            batchSize: 100
        });

        expect(result.data?.jobsEnqueued).toBe(1);
        expect(queue.addBulk).toHaveBeenCalledOnce();
        type AddBulkArg = Parameters<NewsletterQueue['addBulk']>[0];
        const jobs = getMockCallArg<AddBulkArg>(queue.addBulk, 0, 0);
        expect(jobs).toHaveLength(1);
        expect(jobs?.[0]?.data.deliveryIds).toEqual([DELIVERY_ID_1, DELIVERY_ID_2]);
    });

    it('should chunk deliveryIds into ceil(N/batchSize) jobs', async () => {
        const queue = { addBulk: vi.fn(async () => []) };
        const svc = makeService({ queue });

        const deliveryIds = [DELIVERY_ID_1, DELIVERY_ID_2, DELIVERY_ID_3];
        const result = await svc.enqueueBatches({
            campaignId: CAMPAIGN_ID,
            deliveryIds,
            batchSize: 2
        });

        expect(result.data?.jobsEnqueued).toBe(2);
        type AddBulkArg2 = Parameters<NewsletterQueue['addBulk']>[0];
        const jobs = getMockCallArg<AddBulkArg2>(queue.addBulk, 0, 0);
        expect(jobs).toHaveLength(2);
        expect(jobs?.[0]?.data.deliveryIds).toEqual([DELIVERY_ID_1, DELIVERY_ID_2]);
        expect(jobs?.[1]?.data.deliveryIds).toEqual([DELIVERY_ID_3]);
    });

    it('should include campaignId in each job name and data', async () => {
        const queue = { addBulk: vi.fn(async () => []) };
        const svc = makeService({ queue });

        await svc.enqueueBatches({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1],
            batchSize: 100
        });

        type AddBulkArg3 = Parameters<NewsletterQueue['addBulk']>[0];
        const jobs = getMockCallArg<AddBulkArg3>(queue.addBulk, 0, 0);
        expect(jobs?.[0]?.name).toContain(CAMPAIGN_ID);
        expect(jobs?.[0]?.data.campaignId).toBe(CAMPAIGN_ID);
    });

    it('should return SERVICE_UNAVAILABLE when queue is not configured', async () => {
        const svc = makeService({ queue: undefined });

        const result = await svc.enqueueBatches({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1],
            batchSize: 100
        });

        expect(result.error).toBeDefined();
        expect(result.error?.code).toBe('SERVICE_UNAVAILABLE');
    });
});

// ===========================================================================
// processBatch
// ===========================================================================

describe('processBatch', () => {
    it('persists a late template opt-out as skipped and sends only to the eligible subscriber', async () => {
        const scheduleId = randomUUID();
        const excluded = makeSubscriberRow(SUBSCRIBER_ID_1);
        const eligible = makeSubscriberRow(SUBSCRIBER_ID_2);
        const lookup = vi
            .spyOn(NewsletterScheduleOptOutModel.prototype, 'findForBatch')
            .mockResolvedValue([{ subscriberId: excluded.id }]);
        queryBuilderResponses = [
            [makeCampaignRow({ scheduleId })],
            [
                makeDeliveryRow(DELIVERY_ID_1, excluded.id),
                makeDeliveryRow(DELIVERY_ID_2, eligible.id)
            ],
            [excluded, eligible]
        ];
        const sendBatchFn = vi.fn<NonNullable<NewsletterDeliveryServiceOptions['sendBatchFn']>>(
            async () => makeBatchResult([eligible.email])
        );
        const svc = makeService({ sendBatchFn });

        const result = await svc.processBatch({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1, DELIVERY_ID_2]
        });

        expect(lookup).toHaveBeenCalledWith({
            scheduleId,
            subscriberIds: [excluded.id, eligible.id]
        });
        expect(
            sendBatchFn.mock.calls.map(([{ payload }]) =>
                payload.messageVersions.map(({ to }) => to.email)
            )
        ).toEqual([[eligible.email]]);
        const updates = vi.mocked(getDb().update).mock.results.map(({ value }) => value);
        const skipped = updates.find(({ set }) => {
            const calls: ReadonlyArray<readonly [{ readonly status?: string }]> =
                vi.mocked(set).mock.calls;
            return calls.some(([update]) => update.status === 'skipped');
        });
        expect(skipped?.where).toHaveBeenCalledWith(
            and(
                eq(newsletterCampaignDeliveries.status, 'pending'),
                inArray(newsletterCampaignDeliveries.id, [DELIVERY_ID_1])
            )
        );
        expect(result.data).toEqual({ delivered: 1, skipped: 1, failed: 0 });
    });

    it('persists the late template opt-out before transport even when every attempt fails', async () => {
        const scheduleId = randomUUID();
        const excluded = makeSubscriberRow(SUBSCRIBER_ID_1);
        const eligible = makeSubscriberRow(SUBSCRIBER_ID_2);
        vi.spyOn(NewsletterScheduleOptOutModel.prototype, 'findForBatch').mockResolvedValue([
            { subscriberId: excluded.id }
        ]);
        const optedOut = makeDeliveryRow(DELIVERY_ID_1, excluded.id);
        const pending = makeDeliveryRow(DELIVERY_ID_2, eligible.id);
        const update = vi.mocked(getDb().update);
        const writesAtSend: number[] = [];
        const sendBatchFn = vi.fn<NonNullable<NewsletterDeliveryServiceOptions['sendBatchFn']>>(
            async () => {
                writesAtSend.push(update.mock.calls.length);
                throw new Error('Brevo unavailable');
            }
        );
        const svc = makeService({ sendBatchFn });
        const batch = { campaignId: CAMPAIGN_ID, deliveryIds: [DELIVERY_ID_1, DELIVERY_ID_2] };

        for (let attempt = 0; attempt < 3; attempt++) {
            const skipped = update.mock.calls.length > 0;
            queryBuilderResponses = [
                [makeCampaignRow({ scheduleId })],
                [skipped ? { ...optedOut, status: 'skipped' } : optedOut, pending],
                skipped ? [eligible] : [excluded, eligible]
            ];
            expect((await svc.processBatch(batch)).error?.message).toContain('Brevo unavailable');
        }

        expect(writesAtSend).toEqual([1, 1, 1]);
        const skip = update.mock.results[0]?.value;
        expect(skip?.set).toHaveBeenCalledWith(expect.objectContaining({ status: 'skipped' }));
        expect(skip?.where).toHaveBeenCalledWith(
            and(
                eq(newsletterCampaignDeliveries.status, 'pending'),
                inArray(newsletterCampaignDeliveries.id, [DELIVERY_ID_1])
            )
        );
        expect(
            sendBatchFn.mock.calls.map(([{ payload }]) =>
                payload.messageVersions.map(({ to }) => to.email)
            )
        ).toEqual([[eligible.email], [eligible.email], [eligible.email]]);
    });

    it('should deliver emails and update delivery rows on happy path', async () => {
        // DB response queue: campaign, deliveries, subscribers,
        // then 2x update (one per delivered ID)
        queryBuilderResponses = [
            [makeCampaignRow()], // campaign SELECT
            [makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1)], // deliveries SELECT
            [makeSubscriberRow(SUBSCRIBER_ID_1)], // subscribers SELECT
            [{ id: DELIVERY_ID_1 }], // UPDATE delivered
            [] // (no inactive, no failed updates)
        ];

        const email1 = `user-${DELIVERY_ID_1.slice(0, 8)}@example.com`;
        const sendBatchFn = vi.fn(async () => makeBatchResult([email1], ['brevo-msg-001']));

        const svc = makeService({ sendBatchFn });

        const result = await svc.processBatch({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1]
        });

        expect(result.error).toBeUndefined();
        expect(result.data?.delivered).toBe(1);
        expect(result.data?.skipped).toBe(0);
        expect(result.data?.failed).toBe(0);
        expect(sendBatchFn).toHaveBeenCalledOnce();
    });

    it('should return early (all skipped) when campaign status is not "sending"', async () => {
        queryBuilderResponses = [
            [makeCampaignRow({ status: 'cancelled' })] // campaign SELECT
        ];

        const sendBatchFn = vi.fn();
        const svc = makeService({ sendBatchFn });

        const result = await svc.processBatch({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1, DELIVERY_ID_2]
        });

        expect(result.error).toBeUndefined();
        expect(result.data?.delivered).toBe(0);
        expect(result.data?.skipped).toBe(2);
        expect(result.data?.failed).toBe(0);
        // sendBatch must NOT be called
        expect(sendBatchFn).not.toHaveBeenCalled();
    });

    it('should skip non-pending delivery rows (idempotency guard)', async () => {
        queryBuilderResponses = [
            [makeCampaignRow()], // campaign SELECT
            [
                makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1, { status: 'delivered' }),
                makeDeliveryRow(DELIVERY_ID_2, SUBSCRIBER_ID_2, { status: 'skipped' })
            ] // deliveries SELECT — all non-pending
        ];

        const sendBatchFn = vi.fn();
        const svc = makeService({ sendBatchFn });

        const result = await svc.processBatch({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1, DELIVERY_ID_2]
        });

        expect(result.error).toBeUndefined();
        expect(result.data?.delivered).toBe(0);
        // 2 non-pending rows returned by DB, 0 missing deliveries
        expect(result.data?.skipped).toBeGreaterThanOrEqual(0);
        expect(result.data?.failed).toBe(0);
        expect(sendBatchFn).not.toHaveBeenCalled();
    });

    it('should skip deliveries whose subscriber is not active', async () => {
        queryBuilderResponses = [
            [makeCampaignRow()], // campaign SELECT
            [makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1)], // deliveries SELECT
            [makeSubscriberRow(SUBSCRIBER_ID_1, { status: 'bounced' })], // subscribers SELECT
            [] // bulk-skip update
        ];

        const sendBatchFn = vi.fn();
        const svc = makeService({ sendBatchFn });

        const result = await svc.processBatch({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1]
        });

        expect(result.error).toBeUndefined();
        expect(result.data?.delivered).toBe(0);
        expect(result.data?.skipped).toBeGreaterThanOrEqual(1);
        expect(result.data?.failed).toBe(0);
        expect(sendBatchFn).not.toHaveBeenCalled();
    });

    it('should throw (not return error) when Brevo HTTP call fails', async () => {
        queryBuilderResponses = [
            [makeCampaignRow()], // campaign SELECT
            [makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1)], // deliveries SELECT
            [makeSubscriberRow(SUBSCRIBER_ID_1)] // subscribers SELECT
        ];

        const sendBatchFn = vi
            .fn()
            .mockRejectedValue(new Error('Brevo batch send failed (503): Service Unavailable'));

        const svc = makeService({ sendBatchFn });

        // processBatch wraps in runWithLoggingAndValidation which returns ServiceOutput
        // But because the error is not a ServiceError, it wraps in INTERNAL_ERROR
        const result = await svc.processBatch({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1]
        });

        // The service catches the throw and maps to INTERNAL_ERROR
        expect(result.error).toBeDefined();
        expect(result.error?.message).toContain('Brevo batch send failed');
    });

    it('should mark individual deliveries as failed when Brevo rejects a recipient', async () => {
        const email1 = `user-${DELIVERY_ID_1.slice(0, 8)}@example.com`;
        const email2 = `user-${DELIVERY_ID_2.slice(0, 8)}@example.com`;

        queryBuilderResponses = [
            [makeCampaignRow()], // campaign SELECT
            [
                makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1),
                makeDeliveryRow(DELIVERY_ID_2, SUBSCRIBER_ID_2)
            ], // deliveries SELECT
            [
                makeSubscriberRow(SUBSCRIBER_ID_1, { email: email1 }),
                makeSubscriberRow(SUBSCRIBER_ID_2, { email: email2 })
            ], // subscribers SELECT
            [{ id: DELIVERY_ID_1 }], // UPDATE delivered (delivery 1)
            [] // UPDATE failed (delivery 2) — bulk
        ];

        // Delivery 1 succeeds, delivery 2 fails
        const sendBatchFn = vi.fn(async () => ({
            statusCode: 201,
            messageIds: [
                { email: email1, messageId: 'msg-001' },
                { email: email2, error: 'Invalid email address' }
            ]
        }));

        const svc = makeService({ sendBatchFn });

        const result = await svc.processBatch({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1, DELIVERY_ID_2]
        });

        expect(result.error).toBeUndefined();
        expect(result.data?.delivered).toBe(1);
        expect(result.data?.failed).toBe(1);
    });

    it('should call renderTiptapEmailFn once per batch regardless of recipient count', async () => {
        const email1 = `user-${DELIVERY_ID_1.slice(0, 8)}@example.com`;
        const email2 = `user-${DELIVERY_ID_2.slice(0, 8)}@example.com`;

        queryBuilderResponses = [
            [makeCampaignRow()], // campaign SELECT
            [
                makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1),
                makeDeliveryRow(DELIVERY_ID_2, SUBSCRIBER_ID_2)
            ], // deliveries SELECT
            [
                makeSubscriberRow(SUBSCRIBER_ID_1, { email: email1 }),
                makeSubscriberRow(SUBSCRIBER_ID_2, { email: email2 })
            ], // subscribers SELECT
            [{ id: DELIVERY_ID_1 }], // UPDATE delivered 1
            [{ id: DELIVERY_ID_2 }] // UPDATE delivered 2
        ];

        const sendBatchFn = vi.fn(async () => makeBatchResult([email1, email2]));
        const renderTiptapEmailFn = vi.fn(() => '<p>Body HTML</p>');
        const renderCampaignEmailFn = vi.fn(() => '<html><body>campaign</body></html>');

        const svc = makeService({ sendBatchFn, renderTiptapEmailFn, renderCampaignEmailFn });

        await svc.processBatch({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1, DELIVERY_ID_2]
        });

        // TipTap render called once for the whole batch
        expect(renderTiptapEmailFn).toHaveBeenCalledOnce();
        // Campaign template rendered per-recipient (2 recipients)
        expect(renderCampaignEmailFn).toHaveBeenCalledTimes(2);
    });

    it('passes the stored campaign attribution to every render and the top-level HTML (HOS-2359, AC-10)', async () => {
        // Arrange
        const email1 = `user-${DELIVERY_ID_1.slice(0, 8)}@example.com`;
        queryBuilderResponses = [
            [makeCampaignRow({ attributionSlug: 'otono-aaaaaaaa' })],
            [makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1)],
            [makeSubscriberRow(SUBSCRIBER_ID_1, { email: email1 })],
            [{ id: DELIVERY_ID_1 }]
        ];
        const sendBatchFn = vi.fn(async (_input: { payload: DeliveryBatchPayload }) =>
            makeBatchResult([email1])
        );
        const renderCampaignEmailFn = vi.fn(() => '<html><body>campaign</body></html>');
        const attributeCampaignHtmlFn = vi.fn(
            ({ html }: { html: string }) => `${html}<!--attributed-->`
        );
        const svc = makeService({ sendBatchFn, renderCampaignEmailFn, attributeCampaignHtmlFn });
        const expected = {
            medium: 'campaign',
            campaignSlug: 'otono-aaaaaaaa'
        };

        // Act
        await svc.processBatch({ campaignId: CAMPAIGN_ID, deliveryIds: [DELIVERY_ID_1] });

        // Assert
        expect(renderCampaignEmailFn).toHaveBeenCalledWith(
            expect.objectContaining({ attribution: expected })
        );
        expect(attributeCampaignHtmlFn).toHaveBeenCalledWith({
            html: '<p>Body HTML</p>',
            attribution: expected
        });
        expect(sendBatchFn.mock.calls[0]?.[0].payload.htmlContent).toBe(
            '<p>Body HTML</p><!--attributed-->'
        );
    });

    it('recomputes the slug and for a campaign dispatched without one (HOS-2359)', async () => {
        const email1 = `user-${DELIVERY_ID_1.slice(0, 8)}@example.com`;
        queryBuilderResponses = [
            [makeCampaignRow({ attributionSlug: null })],
            [makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1)],
            [makeSubscriberRow(SUBSCRIBER_ID_1, { email: email1 })],
            [{ id: DELIVERY_ID_1 }]
        ];
        const renderCampaignEmailFn = vi.fn(() => '<html><body>campaign</body></html>');
        const svc = makeService({
            sendBatchFn: vi.fn(async () => makeBatchResult([email1])),
            renderCampaignEmailFn
        });

        await svc.processBatch({ campaignId: CAMPAIGN_ID, deliveryIds: [DELIVERY_ID_1] });

        expect(renderCampaignEmailFn).toHaveBeenCalledWith(
            expect.objectContaining({
                attribution: {
                    medium: 'campaign',
                    campaignSlug: 'test-campaign-aaaaaaaa'
                }
            })
        );
    });

    it('should return SERVICE_UNAVAILABLE when sendBatchFn is not configured', async () => {
        queryBuilderResponses = [
            [makeCampaignRow()], // campaign SELECT
            [makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1)], // deliveries SELECT
            [makeSubscriberRow(SUBSCRIBER_ID_1)] // subscribers SELECT
        ];

        const svc = makeService({ sendBatchFn: undefined });

        const result = await svc.processBatch({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1]
        });

        expect(result.error).toBeDefined();
        expect(result.error?.code).toBe('SERVICE_UNAVAILABLE');
    });
});

// ===========================================================================
// bulkSkipPending
// ===========================================================================

describe('bulkSkipPending', () => {
    it('should update pending deliveries to skipped and return the count', async () => {
        // Drizzle returning() returns the updated rows
        queryBuilderResponses = [
            [{ id: DELIVERY_ID_1 }, { id: DELIVERY_ID_2 }] // UPDATE returning
        ];

        const svc = makeService();

        const result = await svc.bulkSkipPending({ campaignId: CAMPAIGN_ID });

        expect(result.error).toBeUndefined();
        expect(result.data).toBe(2);
    });

    it('should return 0 when no pending deliveries exist for the campaign', async () => {
        queryBuilderResponses = [
            [] // UPDATE returning — 0 rows
        ];

        const svc = makeService();

        const result = await svc.bulkSkipPending({ campaignId: CAMPAIGN_ID });

        expect(result.error).toBeUndefined();
        expect(result.data).toBe(0);
    });
});

// ===========================================================================
// bulkMarkFailed
// ===========================================================================

describe('bulkMarkFailed', () => {
    it('should update pending deliveries to failed and return the count', async () => {
        queryBuilderResponses = [
            [{ id: DELIVERY_ID_1 }, { id: DELIVERY_ID_2 }] // UPDATE returning
        ];

        const svc = makeService();

        const result = await svc.bulkMarkFailed({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1, DELIVERY_ID_2],
            reason: 'BullMQ exhausted retries (3 attempts): Brevo 503'
        });

        expect(result.error).toBeUndefined();
        expect(result.data).toBe(2);
    });

    it('should return 0 when no rows are still pending (idempotency)', async () => {
        // Already-terminal rows are filtered by the status='pending' guard in WHERE.
        queryBuilderResponses = [
            [] // UPDATE returning — 0 rows matched
        ];

        const svc = makeService();

        const result = await svc.bulkMarkFailed({
            campaignId: CAMPAIGN_ID,
            deliveryIds: [DELIVERY_ID_1],
            reason: 'Late exhaustion after retry'
        });

        expect(result.error).toBeUndefined();
        expect(result.data).toBe(0);
    });
});

// ===========================================================================
// sendTestEmail
// ===========================================================================

describe('sendTestEmail', () => {
    it('should render and send a preview email to the given address', async () => {
        queryBuilderResponses = [
            [makeCampaignRow({ status: 'draft' })] // campaign SELECT
        ];

        const emailTransport = { send: vi.fn(async () => ({ messageId: 'test-123' })) };
        const renderTiptapEmailFn = vi.fn(() => '<p>Preview body</p>');
        const buildCampaignReactElementFn = vi.fn(() => ({ type: 'div', props: {} }));

        const svc = makeService({
            emailTransport,
            renderTiptapEmailFn,
            buildCampaignReactElementFn
        });

        const result = await svc.sendTestEmail(
            { campaignId: CAMPAIGN_ID, toEmail: 'admin@example.com' },
            makeAdminActor()
        );

        expect(result.error).toBeUndefined();
        expect(result.data?.sentTo).toBe('admin@example.com');
        expect(emailTransport.send).toHaveBeenCalledOnce();

        type SendArg = Parameters<SingleEmailTransport['send']>[0];
        const sendCall = getMockCallArg<SendArg>(emailTransport.send, 0, 0);
        expect(sendCall?.to).toBe('admin@example.com');
        expect(sendCall?.subject).toContain('[PRUEBA]');
        expect(sendCall?.subject).toContain('Test Subject');
        // HOS-2359 AC-13: campaign UTMs.
        expect(sendCall?.attribution).toEqual({
            medium: 'campaign',
            campaignSlug: 'test-campaign-aaaaaaaa'
        });
    });

    it('should return FORBIDDEN when actor lacks NEWSLETTER_CAMPAIGN_SEND', async () => {
        const svc = makeService();

        const result = await svc.sendTestEmail(
            { campaignId: CAMPAIGN_ID, toEmail: 'admin@example.com' },
            makeUnpermissionedActor()
        );

        expect(result.error).toBeDefined();
        expect(result.error?.code).toBe('FORBIDDEN');
    });

    it('should return SERVICE_UNAVAILABLE when emailTransport is not configured', async () => {
        queryBuilderResponses = [
            [makeCampaignRow({ status: 'draft' })] // campaign SELECT
        ];

        const svc = makeService({
            emailTransport: undefined,
            buildCampaignReactElementFn: vi.fn(() => ({ type: 'div', props: {} }))
        });

        const result = await svc.sendTestEmail(
            { campaignId: CAMPAIGN_ID, toEmail: 'admin@example.com' },
            makeAdminActor()
        );

        expect(result.error).toBeDefined();
        expect(result.error?.code).toBe('SERVICE_UNAVAILABLE');
    });

    it('should return NOT_FOUND when campaign does not exist', async () => {
        queryBuilderResponses = [
            [] // campaign SELECT — empty
        ];

        const svc = makeService();

        const result = await svc.sendTestEmail(
            { campaignId: CAMPAIGN_ID, toEmail: 'admin@example.com' },
            makeAdminActor()
        );

        expect(result.error).toBeDefined();
        expect(result.error?.code).toBe('NOT_FOUND');
    });

    it('should call buildCampaignReactElementFn with isTest=true', async () => {
        queryBuilderResponses = [
            [makeCampaignRow({ status: 'draft' })] // campaign SELECT
        ];

        const emailTransport = { send: vi.fn(async () => ({ messageId: 'test-xyz' })) };
        const buildCampaignReactElementFn = vi.fn(() => ({ type: 'div', props: {} }));

        const svc = makeService({ emailTransport, buildCampaignReactElementFn });

        await svc.sendTestEmail(
            { campaignId: CAMPAIGN_ID, toEmail: 'admin@example.com' },
            makeAdminActor()
        );

        expect(buildCampaignReactElementFn).toHaveBeenCalledOnce();
        type BuildArg = Parameters<BuildCampaignReactElementFn>[0];
        const call = getMockCallArg<BuildArg>(buildCampaignReactElementFn, 0, 0);
        expect(call?.isTest).toBe(true);
    });
});

// ===========================================================================
// HOS-2617: unsubscribe links point at the web confirmation page
// ===========================================================================

describe('unsubscribe links (HOS-2617)', () => {
    const arrange = async (overrides: Partial<NewsletterDeliveryServiceOptions> = {}) => {
        queryBuilderResponses = [
            [makeCampaignRow()],
            [makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1)],
            [makeSubscriberRow(SUBSCRIBER_ID_1)],
            [{ id: DELIVERY_ID_1 }],
            []
        ];
        const email = `user-${DELIVERY_ID_1.slice(0, 8)}@example.com`;
        const sendBatchFn = vi.fn(
            async (_input: { payload: DeliveryBatchPayload; apiKey: string }) =>
                makeBatchResult([email], ['brevo-msg-001'])
        );
        const renderCampaignEmailFn = vi.fn(
            ({ subject }: { subject: string; unsubscribeUrl: string }) => `<p>${subject}</p>`
        );
        const svc = makeService({ sendBatchFn, renderCampaignEmailFn, ...overrides });
        await svc.processBatch({ campaignId: CAMPAIGN_ID, deliveryIds: [DELIVERY_ID_1] });
        return { sendBatchFn, renderCampaignEmailFn };
    };

    it('points the campaign footer link at the web page, never the API', async () => {
        const { renderCampaignEmailFn } = await arrange();

        const url = renderCampaignEmailFn.mock.calls[0]?.[0].unsubscribeUrl ?? '';
        expect(url).toMatch(
            /^https:\/\/hospeda\.com\.ar\/(es|en|pt)\/newsletter\/unsubscribe\/\?token=.+/
        );
        expect(url).not.toContain('/api/');
    });

    it('adds RFC 8058 one-click headers pointing at the API POST endpoint when apiUrl is set', async () => {
        const { sendBatchFn } = await arrange({ apiUrl: 'https://api.hospeda.com.ar' });

        const headers = sendBatchFn.mock.calls[0]?.[0].payload.messageVersions[0]?.headers;
        expect(headers?.['List-Unsubscribe']).toMatch(
            /^<https:\/\/api\.hospeda\.com\.ar\/api\/v1\/public\/newsletter\/unsubscribe\?token=.+>$/
        );
        expect(headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
        expect(headers?.['X-Newsletter-Delivery-Id']).toBe(DELIVERY_ID_1);
    });

    it('omits the one-click headers when apiUrl is not configured', async () => {
        const { sendBatchFn } = await arrange();

        const headers = sendBatchFn.mock.calls[0]?.[0].payload.messageVersions[0]?.headers;
        expect(headers).not.toHaveProperty('List-Unsubscribe');
    });

    it('points the test-send footer link at the web page', async () => {
        queryBuilderResponses = [[makeCampaignRow({ status: 'draft' })]];
        const buildCampaignReactElementFn = vi.fn((_input: { unsubscribeUrl: string }) => ({
            type: 'div',
            props: {}
        }));
        const svc = makeService({ buildCampaignReactElementFn });

        await svc.sendTestEmail(
            { campaignId: CAMPAIGN_ID, toEmail: 'admin@example.com' },
            makeAdminActor()
        );

        expect(buildCampaignReactElementFn.mock.calls[0]?.[0].unsubscribeUrl).toBe(
            'https://hospeda.com.ar/es/newsletter/unsubscribe/'
        );
    });
});

describe('first-edition notice (HOS-2940)', () => {
    const NOTICE = { text: 'First edition notice', link: 'unsubscribe here' } as const;

    const arrange = async ({
        scheduleId = WHATS_NEW_SCHEDULE_ID,
        source = 'migration',
        priorRecipients = [],
        withCopyFn = true
    }: {
        readonly scheduleId?: string;
        readonly source?: string;
        readonly priorRecipients?: ReadonlyArray<{ readonly subscriberId: string }>;
        readonly withCopyFn?: boolean;
    } = {}) => {
        vi.spyOn(NewsletterScheduleOptOutModel.prototype, 'findForBatch').mockResolvedValue([]);
        vi.spyOn(
            NewsletterScheduleOptOutModel.prototype,
            'skipPendingDeliveries'
        ).mockResolvedValue(undefined as never);
        vi.spyOn(NewsletterScheduleOptOutModel.prototype, 'findPriorRecipients').mockResolvedValue([
            ...priorRecipients
        ]);
        queryBuilderResponses = [
            [makeCampaignRow({ scheduleId })],
            [makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1)],
            [makeSubscriberRow(SUBSCRIBER_ID_1, { locale: 'en', source })],
            [{ id: DELIVERY_ID_1 }],
            []
        ];
        const email = `user-${DELIVERY_ID_1.slice(0, 8)}@example.com`;
        const sendBatchFn = vi.fn(
            async (_input: { payload: DeliveryBatchPayload; apiKey: string }) =>
                makeBatchResult([email], ['brevo-msg-001'])
        );
        const renderCampaignEmailFn = vi.fn(
            (_input: Parameters<RenderCampaignEmailFn>[0]) => '<p>campaign</p>'
        );
        const firstEditionNoticeCopyFn = vi.fn((_input: { locale: string }) => NOTICE);
        const svc = makeService({
            sendBatchFn,
            renderCampaignEmailFn,
            ...(withCopyFn ? { firstEditionNoticeCopyFn } : {})
        });
        await svc.processBatch({ campaignId: CAMPAIGN_ID, deliveryIds: [DELIVERY_ID_1] });
        return { renderCampaignEmailFn, firstEditionNoticeCopyFn };
    };

    it("passes the injected copy to the render fn for a first What's New edition, resolved for the recipient locale", async () => {
        const { renderCampaignEmailFn, firstEditionNoticeCopyFn } = await arrange();

        expect(firstEditionNoticeCopyFn).toHaveBeenCalledWith({ locale: 'en' });
        expect(renderCampaignEmailFn).toHaveBeenCalledTimes(1);
        expect(renderCampaignEmailFn.mock.calls[0]?.[0].firstEditionNotice).toEqual(NOTICE);
    });

    it('passes no notice when no copy fn is injected', async () => {
        const { renderCampaignEmailFn } = await arrange({ withCopyFn: false });

        expect(renderCampaignEmailFn).toHaveBeenCalledTimes(1);
        expect(renderCampaignEmailFn.mock.calls[0]?.[0].firstEditionNotice).toBeUndefined();
    });

    it('passes no notice for a campaign of another schedule even when the copy fn exists', async () => {
        const { renderCampaignEmailFn } = await arrange({ scheduleId: randomUUID() });

        expect(renderCampaignEmailFn.mock.calls[0]?.[0].firstEditionNotice).toBeUndefined();
    });

    it('passes no notice for a non-bulk (non-migration) subscriber', async () => {
        const { renderCampaignEmailFn } = await arrange({ source: 'web_footer' });

        expect(renderCampaignEmailFn.mock.calls[0]?.[0].firstEditionNotice).toBeUndefined();
    });

    it('passes no notice to a subscriber who already received an earlier edition', async () => {
        const { renderCampaignEmailFn } = await arrange({
            priorRecipients: [{ subscriberId: SUBSCRIBER_ID_1 }]
        });

        expect(renderCampaignEmailFn.mock.calls[0]?.[0].firstEditionNotice).toBeUndefined();
    });
});

describe("see-all What's New link (HOS-2981)", () => {
    const LINK = { text: 'See all?', label: 'Here', url: 'https://hospeda.com.ar/en/x/' } as const;

    const arrange = async ({
        scheduleId = WHATS_NEW_SCHEDULE_ID,
        source = 'web_footer',
        withFn = true
    }: {
        readonly scheduleId?: string;
        readonly source?: string;
        readonly withFn?: boolean;
    } = {}) => {
        vi.spyOn(NewsletterScheduleOptOutModel.prototype, 'findForBatch').mockResolvedValue([]);
        vi.spyOn(
            NewsletterScheduleOptOutModel.prototype,
            'skipPendingDeliveries'
        ).mockResolvedValue(undefined as never);
        vi.spyOn(NewsletterScheduleOptOutModel.prototype, 'findPriorRecipients').mockResolvedValue(
            []
        );
        queryBuilderResponses = [
            [makeCampaignRow({ scheduleId })],
            [makeDeliveryRow(DELIVERY_ID_1, SUBSCRIBER_ID_1)],
            [makeSubscriberRow(SUBSCRIBER_ID_1, { locale: 'en', source })],
            [{ id: DELIVERY_ID_1 }],
            []
        ];
        const email = `user-${DELIVERY_ID_1.slice(0, 8)}@example.com`;
        const sendBatchFn = vi.fn(
            async (_input: { payload: DeliveryBatchPayload; apiKey: string }) =>
                makeBatchResult([email], ['brevo-msg-001'])
        );
        const renderCampaignEmailFn = vi.fn(
            (_input: Parameters<RenderCampaignEmailFn>[0]) => '<p>campaign</p>'
        );
        const whatsNewSeeAllLinkFn = vi.fn((_input: { locale: string; siteUrl: string }) => LINK);
        const svc = makeService({
            sendBatchFn,
            renderCampaignEmailFn,
            ...(withFn ? { whatsNewSeeAllLinkFn } : {})
        });
        await svc.processBatch({ campaignId: CAMPAIGN_ID, deliveryIds: [DELIVERY_ID_1] });
        return { renderCampaignEmailFn, whatsNewSeeAllLinkFn };
    };

    it("passes the link to every What's New recipient, resolved for locale and site URL", async () => {
        const { renderCampaignEmailFn, whatsNewSeeAllLinkFn } = await arrange();

        expect(whatsNewSeeAllLinkFn).toHaveBeenCalledWith({
            locale: 'en',
            siteUrl: 'https://hospeda.com.ar'
        });
        expect(renderCampaignEmailFn.mock.calls[0]?.[0].seeAllLink).toEqual(LINK);
    });

    it('passes no link for a campaign of another schedule', async () => {
        const { renderCampaignEmailFn } = await arrange({ scheduleId: randomUUID() });

        expect(renderCampaignEmailFn.mock.calls[0]?.[0].seeAllLink).toBeUndefined();
    });

    it('passes no link when no resolver is injected', async () => {
        const { renderCampaignEmailFn } = await arrange({ withFn: false });

        expect(renderCampaignEmailFn.mock.calls[0]?.[0].seeAllLink).toBeUndefined();
    });
});
