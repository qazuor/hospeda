/**
 * Integration tests for the venue / experience branch of
 * `POST /api/v1/protected/ai/search-chat` (HOS-3049).
 *
 * Same route, same gates as the accommodation search: auth (401) → request
 * validation (400) → monthly quota (403 LIMIT_REACHED) → handler. The handler
 * is the shared listing pipeline, driven by the vertical registry. The LLM is a
 * stub: `generateObject` returns the per-test object, `streamText` yields fixed
 * deltas. No real model is ever called.
 *
 * @module test/integration/ai/listing-search-chat
 */

process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
process.env.HOSPEDA_AI_VAULT_MASTER_KEY = 'test-vault-master-key-for-integration-tests-32chr';

const {
    generateObjectCalls,
    nextGenerateObject,
    streamTextCalls,
    limitsForTest,
    searchCallCount,
    amenityRows,
    featureRows,
    destinationRows,
    mockRecordAiUsage,
    mockApiLogger
} = vi.hoisted(() => ({
    generateObjectCalls: [] as Array<{
        feature: string;
        prompt: string;
        systemPrompt?: string;
    }>,
    nextGenerateObject: { current: { confidence: 0.9, entities: {} } as unknown },
    streamTextCalls: [] as Array<{ feature: string; system?: string }>,
    limitsForTest: { current: new Map<string, number>() },
    searchCallCount: { current: 0 },
    amenityRows: { current: [] as Array<{ id: string; slug: string }> },
    featureRows: { current: [] as Array<{ id: string; slug: string }> },
    destinationRows: { current: [] as Array<{ id: string }> },
    mockRecordAiUsage: vi.fn(async (_input: Record<string, unknown>) => undefined),
    mockApiLogger: { info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }
}));

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        effectiveSet: async () => ({
            entitlements: { get: () => undefined },
            limits: { get: ({ key }: { key: string }) => limitsForTest.current.get(key) }
        })
    })
}));

vi.mock('@repo/ai-core', async (importOriginal) => {
    const { composeSystemPrompt, DEFAULT_PROMPTS } =
        await importOriginal<typeof import('@repo/ai-core')>();
    class AiEngineError extends Error {
        readonly engineCode: string;
        constructor(engineCode: string, message?: string) {
            super(message ?? engineCode);
            this.engineCode = engineCode;
        }
    }
    class AiFeatureNotConfiguredError extends Error {}
    return {
        AiEngineError,
        AiFeatureNotConfiguredError,
        StubProvider: class {},
        OpenAiAdapter: class {},
        AnthropicAdapter: class {},
        getMonthlyCallCount: vi.fn(async () => searchCallCount.current),
        recordAiUsage: mockRecordAiUsage,
        resolveConfig: vi.fn(async () => ({ providers: {}, features: {} })),
        checkCostCeiling: vi.fn(async () => ({ allowed: true })),
        createAiService: vi.fn(() => ({ generateObject: vi.fn() })),
        scrubPii: vi.fn((s: string) => s),
        composeSystemPrompt,
        resolveSystemPrompt: vi.fn(
            async ({ feature }: { feature: keyof typeof DEFAULT_PROMPTS }) => ({
                content: DEFAULT_PROMPTS[feature],
                rules: '',
                source: 'default'
            })
        ),
        resolveFeatureConfig: vi.fn(async () => ({
            enabled: true,
            primaryProvider: 'stub',
            fallbackChain: [],
            model: 'stub-model',
            params: {}
        }))
    };
});

vi.mock('../../../src/services/ai-service.factory', () => ({
    createConfiguredAiService: vi.fn(async () => ({
        generateObject: vi.fn(
            async (args: { feature: string; prompt: string; systemPrompt?: string }) => {
                generateObjectCalls.push({
                    feature: args.feature,
                    prompt: args.prompt,
                    systemPrompt: args.systemPrompt
                });
                return {
                    object: nextGenerateObject.current,
                    usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
                    provider: 'stub',
                    model: 'stub-model',
                    finishReason: 'stop'
                };
            }
        ),
        streamText: vi.fn(async (args: { feature: string; system?: string }) => {
            streamTextCalls.push({ feature: args.feature, system: args.system });
            return {
                stream: (async function* () {
                    yield { delta: 'Buscando…' };
                })(),
                meta: Promise.resolve({
                    usage: { promptTokens: 8, completionTokens: 4, totalTokens: 12 },
                    provider: 'stub',
                    model: 'stub-model',
                    finishReason: 'stop'
                })
            };
        })
    }))
}));

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        getDb: vi.fn(() => ({
            select: () => ({
                from: (table: unknown) => ({
                    where: () => {
                        if (table === actual.amenities) return Promise.resolve(amenityRows.current);
                        if (table === actual.features) return Promise.resolve(featureRows.current);
                        return Promise.resolve(destinationRows.current);
                    }
                })
            })
        }))
    };
});

vi.mock('../../../src/routes/ai/protected/search-chat.persistence', () => ({
    persistSearchChatTurn: vi.fn(async () => ({
        conversationId: 'ffffffff-ffff-4fff-8fff-ffffffffffff'
    }))
}));

vi.mock('../../../src/utils/logger', () => ({ apiLogger: mockApiLogger }));

import { OpenAPIHono } from '@hono/zod-openapi';
import { AiListingSearchFiltersEventSchema, LimitKeyEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { actorMiddleware } from '../../../src/middlewares/actor';
import { createErrorHandler } from '../../../src/middlewares/response';
import { protectedAiSearchChatRoute } from '../../../src/routes/ai/protected/search-chat';
import type { AppBindings } from '../../../src/types';

const TEST_PATH = '/test-listing-search-chat';
const ENDPOINT = `${TEST_PATH}/`;
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const COLON_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const SIN_TACC_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const KARAOKE_ID = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
const RIVER_VIEW_ID = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';

function buildTestApp(): OpenAPIHono<AppBindings> {
    const app = new OpenAPIHono<AppBindings>({ strict: false });
    app.onError(createErrorHandler());
    app.use(actorMiddleware());
    app.route(TEST_PATH, protectedAiSearchChatRoute);
    return app;
}

function headers(input: { readonly authenticated: boolean }): Record<string, string> {
    const base = { 'content-type': 'application/json', accept: 'text/event-stream' };
    if (!input.authenticated) return base;
    return {
        ...base,
        'x-mock-actor-id': USER_ID,
        'x-mock-actor-role': RoleEnum.USER,
        'x-mock-actor-permissions': '[]'
    };
}

/** A request whose only message is `content` (features must be named, HOS-3256). */
function saying(content: string): Record<string, unknown> {
    return { messages: [{ role: 'user', content }] };
}

function body(input: Record<string, unknown>): string {
    return JSON.stringify({
        messages: [{ role: 'user', content: 'una parrilla en Colón' }],
        ...input
    });
}

async function readFrames(res: Response): Promise<Array<{ event: string; data: string }>> {
    const raw = await res.text();
    return raw
        .split('\n\n')
        .filter((block) => block.trim() !== '')
        .map((block) => {
            const lines = block.split('\n');
            const event =
                lines
                    .find((l) => l.startsWith('event: '))
                    ?.slice(7)
                    .trim() ?? '';
            const data =
                lines
                    .find((l) => l.startsWith('data: '))
                    ?.slice(6)
                    .trim() ?? '';
            return { event, data };
        });
}

function filtersFrame(frames: ReadonlyArray<{ event: string; data: string }>): {
    vertical: string;
    params: Record<string, unknown>;
    intent: Record<string, unknown>;
    unappliedTerms?: string[];
    unappliedTermsOmitted?: number;
} {
    const frame = frames.find((f) => f.event === 'filters');
    if (!frame) throw new Error('no filters frame');
    return JSON.parse(frame.data);
}

describe('POST /search-chat — venue / experience verticals (HOS-3049)', () => {
    const app = buildTestApp();

    beforeEach(() => {
        generateObjectCalls.length = 0;
        streamTextCalls.length = 0;
        nextGenerateObject.current = { confidence: 0.9, entities: {} };
        limitsForTest.current = new Map([[LimitKeyEnum.MAX_AI_SEARCH_PER_MONTH, 200]]);
        searchCallCount.current = 0;
        amenityRows.current = [];
        featureRows.current = [{ id: SIN_TACC_ID, slug: 'gluten_free_options' }];
        destinationRows.current = [{ id: COLON_ID }];
        mockRecordAiUsage.mockClear();
    });

    describe('gate order (same as accommodation)', () => {
        it('answers 401 to an anonymous caller, before validation', async () => {
            // Arrange / Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: false }),
                body: JSON.stringify({ vertical: 'nope' })
            });

            // Assert
            expect(res.status).toBe(401);
            expect(generateObjectCalls).toHaveLength(0);
        });

        it('answers 400 to an unknown vertical', async () => {
            // Arrange / Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({ vertical: 'event' })
            });

            // Assert
            expect(res.status).toBe(400);
            expect(generateObjectCalls).toHaveLength(0);
        });

        it('answers 400 to a listing filter that does not exist', async () => {
            // Arrange / Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({ vertical: 'venue', listingFilters: { openNow: true } })
            });

            // Assert
            expect(res.status).toBe(400);
        });

        it('applies the same monthly quota as accommodation (403 LIMIT_REACHED)', async () => {
            // Arrange
            limitsForTest.current = new Map([[LimitKeyEnum.MAX_AI_SEARCH_PER_MONTH, 5]]);
            searchCallCount.current = 5;

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({ vertical: 'experience' })
            });

            // Assert
            expect(res.status).toBe(403);
            expect(await res.json()).toMatchObject({
                error: { code: 'LIMIT_REACHED', details: { limitKey: 'max_ai_search_per_month' } }
            });
            expect(generateObjectCalls).toHaveLength(0);
        });
    });

    describe('venue', () => {
        it('maps a query onto the real venue filters and meters once', async () => {
            // Arrange
            nextGenerateObject.current = {
                confidence: 0.85,
                entities: {
                    city: 'Colón',
                    venueType: 'PARRILLA',
                    priceRange: 'BUDGET',
                    featureSlugs: ['gluten_free_options'],
                    q: null,
                    amenitySlugs: null,
                    minRating: null,
                    businessLine: null
                }
            };

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({ vertical: 'venue', ...saying('una parrilla en Colón sin TACC') })
            });
            const frames = await readFrames(res);

            // Assert
            expect(res.status).toBe(200);
            const filters = filtersFrame(frames);
            expect(filters.vertical).toBe('venue');
            expect(filters.params).toEqual({
                destinationId: COLON_ID,
                type: 'PARRILLA',
                priceRange: 'BUDGET',
                features: [SIN_TACC_ID]
            });
            expect(generateObjectCalls[0]?.systemPrompt).toContain('places to eat and go out');
            expect(generateObjectCalls[0]?.prompt).toContain('gluten_free_options');
            expect(streamTextCalls[0]?.feature).toBe('search');
            expect(frames.map((f) => f.event)).toEqual(['filters', 'token', 'done']);
            expect(mockRecordAiUsage).toHaveBeenCalledTimes(1);
            expect(mockRecordAiUsage.mock.calls[0]?.[0]).toMatchObject({
                feature: 'search',
                status: 'success',
                promptTokens: 18
            });
        });

        it('drops a feature the user did not name (HOS-3256)', async () => {
            // Arrange
            nextGenerateObject.current = {
                confidence: 0.8,
                entities: { venueType: 'PARRILLA', featureSlugs: ['gluten_free_options'] }
            };

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({ vertical: 'venue' })
            });
            const filters = filtersFrame(await readFrames(res));

            // Assert
            expect(filters.params).toEqual({ type: 'PARRILLA' });
            expect(filters.intent).toEqual({ venueType: 'PARRILLA' });
        });

        it('only user messages can name a feature (HOS-3256)', async () => {
            // Arrange
            featureRows.current = [
                { id: KARAOKE_ID, slug: 'karaoke' },
                { id: RIVER_VIEW_ID, slug: 'river_view' }
            ];
            nextGenerateObject.current = {
                confidence: 0.8,
                entities: { featureSlugs: ['karaoke', 'river_view'] }
            };
            const messages = [
                { role: 'user', content: 'bar con karaoke' },
                { role: 'assistant', content: 'tiene vista al río' },
                { role: 'user', content: 'en Colón' }
            ];

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({ vertical: 'venue', messages })
            });
            const filters = filtersFrame(await readFrames(res));

            // Assert
            expect(filters.params).toEqual({ features: [KARAOKE_ID] });
        });

        it('keeps a feature applied in the previous turn (HOS-3256)', async () => {
            // Arrange
            featureRows.current = [{ id: KARAOKE_ID, slug: 'karaoke' }];
            nextGenerateObject.current = {
                confidence: 0.8,
                entities: { featureSlugs: ['karaoke'] }
            };

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({
                    vertical: 'venue',
                    listingFilters: { featureSlugs: ['karaoke'] },
                    ...saying('en Colón')
                })
            });
            const filters = filtersFrame(await readFrames(res));

            // Assert
            expect(filters.params).toEqual({ features: [KARAOKE_ID] });
        });

        it('degrades an unknown catalog slug into q instead of failing', async () => {
            // Arrange
            nextGenerateObject.current = {
                confidence: 0.6,
                entities: { featureSlugs: ['menu_sin_sal'], venueType: null, city: null }
            };

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({ vertical: 'venue', ...saying('un lugar con menu sin sal') })
            });
            const filters = filtersFrame(await readFrames(res));

            // Assert
            expect(res.status).toBe(200);
            expect(filters.params).toEqual({ q: 'menu sin sal' });
            expect(filters.intent).toEqual({ q: 'menu sin sal' });
            expect(filters).not.toHaveProperty('unappliedTerms');
        });

        it('keeps a single-term q and reports the rest in the filters frame', async () => {
            // Arrange: model q + an unknown slug + a city that resolves nowhere.
            destinationRows.current = [];
            nextGenerateObject.current = {
                confidence: 0.7,
                entities: { q: 'pizza', featureSlugs: ['pet_spa'], city: 'Villa Imaginaria' }
            };

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({ vertical: 'venue', ...saying('pizza con pet spa') })
            });
            const filters = filtersFrame(await readFrames(res));

            // Assert
            expect(filters.params).toEqual({ q: 'pizza' });
            expect(filters.unappliedTerms).toEqual(['pet spa', 'Villa Imaginaria']);
            expect(filters).not.toHaveProperty('unappliedTermsOmitted');
        });

        it('caps the listed terms and counts the rest, so the frame validates', async () => {
            // Arrange: own q + 20 unknown slugs + a city that resolves nowhere = 21.
            destinationRows.current = [];
            nextGenerateObject.current = {
                confidence: 0.5,
                entities: {
                    q: 'pizza',
                    featureSlugs: Array.from({ length: 20 }, (_, i) => `nope_${i}`),
                    city: 'Villa Imaginaria'
                }
            };

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({
                    vertical: 'venue',
                    ...saying(Array.from({ length: 20 }, (_, i) => `nope ${i}`).join(', '))
                })
            });
            const filters = filtersFrame(await readFrames(res));

            // Assert
            expect(AiListingSearchFiltersEventSchema.safeParse(filters).success).toBe(true);
            expect(filters.params).toEqual({ q: 'pizza' });
            expect(filters.unappliedTerms).toHaveLength(20);
            expect(filters.unappliedTermsOmitted).toBe(1);
        });
    });

    describe('experience', () => {
        it('maps type and peso prices onto the experience filters (centavos)', async () => {
            // Arrange
            nextGenerateObject.current = {
                confidence: 0.9,
                entities: { experienceType: 'BOAT_TRIP', maxPrice: 20000, minPrice: null }
            };

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({ vertical: 'experience' })
            });
            const filters = filtersFrame(await readFrames(res));

            // Assert
            expect(filters.vertical).toBe('experience');
            expect(filters.params).toEqual({ type: 'BOAT_TRIP', maxPrice: 2000000 });
            expect(generateObjectCalls[0]?.systemPrompt).toContain('tourist experiences');
        });

        it('does not force a rental type on an outing and meters once (HOS-4510)', async () => {
            // Arrange
            nextGenerateObject.current = {
                confidence: 0.9,
                entities: { experienceType: 'KAYAK_RENTAL' }
            };

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({
                    vertical: 'experience',
                    ...saying('kayak al atardecer en el río')
                })
            });
            const filters = filtersFrame(await readFrames(res));

            // Assert
            expect(filters.params).toEqual({ q: 'kayak' });
            expect(generateObjectCalls).toHaveLength(1);
            expect(mockRecordAiUsage).toHaveBeenCalledTimes(1);
        });

        it('sends the broader alternative in the same filters frame (HOS-4510)', async () => {
            // Arrange
            nextGenerateObject.current = {
                confidence: 0.9,
                entities: { experienceType: 'BOAT_TRIP' }
            };

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({ vertical: 'experience', ...saying('paseo en lancha') })
            });
            const filters = filtersFrame(await readFrames(res));

            // Assert
            expect(AiListingSearchFiltersEventSchema.safeParse(filters).success).toBe(true);
            expect(filters.params).toEqual({ type: 'BOAT_TRIP' });
            expect(filters).toHaveProperty('broadenedParams', { q: 'lancha' });
            expect(mockRecordAiUsage).toHaveBeenCalledTimes(1);
        });

        it('keeps a rental type applied in the previous turn (HOS-4510)', async () => {
            // Arrange
            nextGenerateObject.current = {
                confidence: 0.9,
                entities: { experienceType: 'KAYAK_RENTAL' }
            };

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({
                    vertical: 'experience',
                    listingFilters: { experienceType: 'KAYAK_RENTAL' },
                    ...saying('en Colón')
                })
            });
            const filters = filtersFrame(await readFrames(res));

            // Assert
            expect(filters.params).toEqual({ type: 'KAYAK_RENTAL' });
        });

        it('never emits a slot of another vertical', async () => {
            // Arrange: a venue slot in an experience answer.
            nextGenerateObject.current = {
                confidence: 0.9,
                entities: { venueType: 'BAR', experienceType: 'EXCURSION' }
            };

            // Act
            const res = await app.request(ENDPOINT, {
                method: 'POST',
                headers: headers({ authenticated: true }),
                body: body({ vertical: 'experience' })
            });
            const filters = filtersFrame(await readFrames(res));

            // Assert
            expect(filters.params).toEqual({ type: 'EXCURSION', q: 'BAR' });
            expect(filters.intent).not.toHaveProperty('venueType');
        });
    });
});
