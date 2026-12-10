/**
 * Integration tests for `POST /api/v1/protected/ai/chat` (SPEC-200 T-004).
 *
 * Uses the REAL protected streaming route + REAL auth/rate-limit/quota route
 * factory stack. The external seams are stubbed at the module boundary:
 *
 * - the retired `entitlementMiddleware()` (removed by HOS-1416) used to inject tourist entitlements/limits into context
 *   (no longer in the middleware chain; AI_CHAT gate is owner-keyed).
 * - `@repo/db` is stubbed so the handler's ownerId lookup does not require a
 *   real DB connection.
 * - `owner-entitlement` helpers are stubbed to control the owner's billing
 *   state per-test (SPEC-211 Phase 1).
 * - `@repo/ai-core` is stubbed for `AiEngineError`, `getMonthlyCallCount`,
 *   `recordAiUsage`, and `resolveSystemPrompt`.
 * - `createConfiguredAiService()` returns a controlled streaming stub.
 * - `assembleAccommodationContext()` and `persistChatTurn()` are controlled
 *   per-test so we can exercise 404 / timeout / failure behavior without
 *   seeding unrelated tables.
 * - `captureServerAnalyticsEvent()` is a capture spy so event payloads can be
 *   asserted for no-PII compliance.
 *
 * @module test/routes/ai/chat-route
 */

process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';

const {
    streamTextCalls,
    nextStreamDeltas,
    nextMeta,
    nextStreamError,
    getMonthlyCallCountReturn,
    currentEntitlementsForTest,
    currentLimitsForTest,
    currentBillingLoadFailedForTest,
    mockOwnerEntitlements,
    mockOwnerLimits,
    mockOwnerQueryResult,
    resolvedPromptForTest,
    nextContextResult,
    nextContextError,
    featureConfigMaxTokensForTest,
    nextPersistPromise,
    mockAnalyticsCapture,
    mockApiLogger,
    effectiveSetSpy,
    thresholdNoticeSpy
} = vi.hoisted(() => ({
    streamTextCalls: [] as Array<{
        feature: string;
        system?: string;
        messages: Array<{ role: string; content: string }>;
        locale: string;
        params?: { maxTokens?: number };
    }>,
    nextStreamDeltas: { current: ['Hola', ' mundo', '!'] as string[] },
    nextMeta: {
        current: Promise.resolve({
            usage: { promptTokens: 11, completionTokens: 7, totalTokens: 18 },
            provider: 'stub',
            model: 'stub-model',
            finishReason: 'stop'
        }) as Promise<{
            usage: { promptTokens: number; completionTokens: number; totalTokens: number };
            provider: string;
            model: string;
            finishReason: string;
        }>
    },
    nextStreamError: { current: null as unknown },
    getMonthlyCallCountReturn: { current: 0 },
    // Tourist-scoped entitlements/limits (formerly loaded by the retired entitlementMiddleware, now
    // only used by non-AI_CHAT middleware; AI_CHAT gate is owner-keyed since SPEC-211).
    currentEntitlementsForTest: { current: new Set<string>() },
    currentLimitsForTest: { current: new Map<string, number>() },
    currentBillingLoadFailedForTest: { current: false },
    // Owner-scoped billing state (SPEC-211 Phase 1: gate/quota against the listing owner).
    mockOwnerEntitlements: { current: ['ai_chat'] as string[] },
    mockOwnerLimits: { current: new Map<string, number>([['max_ai_chat_per_month', 20]]) },
    // Rows returned by the DB ownerId lookup (empty = 404).
    mockOwnerQueryResult: {
        current: [
            { ownerId: '11111111-1111-1111-1111-111111111111', businessLines: ['food'] }
        ] as Array<{
            ownerId: string;
            businessLines: string[];
        }>
    },
    resolvedPromptForTest: { current: 'Resolved prompt from admin/default.' },
    nextContextResult: {
        current: {
            contextBlock: '## Accommodation: Test Cabin',
            systemMessage: 'SYSTEM MESSAGE',
            accommodationName: 'Test Cabin'
        }
    },
    nextContextError: { current: null as unknown },
    featureConfigMaxTokensForTest: { current: undefined as number | undefined },
    nextPersistPromise: {
        current: Promise.resolve({
            conversationId: '44444444-4444-4444-8444-444444444444'
        }) as Promise<{
            conversationId: string;
        }>
    },
    mockAnalyticsCapture: vi.fn(),
    mockApiLogger: {
        info: vi.fn(),
        warn: vi.fn(),
        debug: vi.fn(),
        error: vi.fn()
    },
    effectiveSetSpy: vi.fn(),
    thresholdNoticeSpy: vi.fn(async () => ({ status: 'NONE' }))
}));

// Test-environment alignment: in the unit vitest config `@repo/service-core/types`
// (imported by `handleRouteError`) and `@repo/service-core` (imported by the chat
// route) load two copies of `ServiceError`, so a refusal thrown inside the handler
// fails `instanceof` and maps to 500. The integration config resolved both to one
// module; this mock makes the route throw the class the error mapper checks.
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

vi.mock('../../../src/services/ai-quota-threshold/ai-quota-threshold-notice', () => ({
    enqueueOwnerAiQuotaThresholdNotice: thresholdNoticeSpy
}));

vi.mock('@repo/ai-core', async () => {
    // HOS-2095: the route appends the reply-language line through the REAL
    // detector; a whole-module mock would leave it `undefined`.
    const language = await vi.importActual<
        typeof import('../../../../../packages/ai-core/src/language/reply-language.js')
    >('../../../../../packages/ai-core/src/language/reply-language.js');

    class AiEngineError extends Error {
        readonly engineCode: string;

        constructor(engineCode: string, message?: string) {
            super(message ?? engineCode);
            this.engineCode = engineCode;
        }
    }

    // AiFeatureNotConfiguredError extends Error (NOT AiEngineError) — mirrors the
    // real class in packages/ai-core/src/config/resolver.ts. Required so that
    // the `instanceof AiFeatureNotConfiguredError` check in ai-error-mapper.ts
    // does not evaluate against `undefined` and crash the mapper.
    class AiFeatureNotConfiguredError extends Error {
        readonly feature: string;
        constructor(feature: string) {
            super(
                `AI feature '${feature}' is not configured in ai_settings. An admin must save a configuration for this feature before it can be used.`
            );
            this.name = 'AiFeatureNotConfiguredError';
            this.feature = feature;
        }
    }

    return {
        appendReplyLanguageInstruction: language.appendReplyLanguageInstruction,
        AiEngineError,
        AiFeatureNotConfiguredError,
        getMonthlyCallCount: vi.fn(async () => getMonthlyCallCountReturn.current),
        recordAiUsage: vi.fn(async () => undefined),
        resolveConfig: vi.fn(async () => ({ providers: {}, features: {} })),
        resolveSystemPrompt: vi.fn(async () => ({
            content: resolvedPromptForTest.current,
            rules: '',
            source: 'default'
        })),
        composeSystemPrompt: vi.fn(
            (input: { readonly content: string; readonly rules: string | null }) => {
                const { content: c, rules: r } = input;
                return r !== null && r.trim() !== '' ? `${c}\n\n${r}` : c;
            }
        ),
        resolveFeatureConfig: vi.fn(async () => ({
            enabled: true,
            primaryProvider: 'openai',
            fallbackChain: [],
            model: 'stub-model',
            params: { maxTokens: featureConfigMaxTokensForTest.current }
        }))
    };
});

/**
 * Mock @repo/db — stub only `getDb` to intercept the inline ownerId lookup
 * (SPEC-211 Phase 1). All other exports (schemas, models, etc.) pass through
 * unchanged via `importOriginal` to avoid breaking transitive consumers.
 */
vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    // The unit config aliases `@repo/db` to the package source, whose entry does
    // not re-export the table objects the route queries; load them explicitly.
    const accommodationSchema = await import(
        '../../../../../packages/db/src/schemas/accommodation/accommodation.dbschema.ts'
    );
    const venueSchema = await import(
        '../../../../../packages/db/src/schemas/venue/venue.dbschema.ts'
    );
    const experienceSchema = await import(
        '../../../../../packages/db/src/schemas/experience/experiences.dbschema.ts'
    );

    const buildChain = (): {
        select: (cols: unknown) => {
            from: (table: unknown) => {
                where: (cond: unknown) => {
                    limit: (
                        n: number
                    ) => Promise<Array<{ ownerId: string; businessLines: string[] }>>;
                };
            };
        };
    } => ({
        select: (_cols: unknown) => ({
            from: (_table: unknown) => ({
                where: (_cond: unknown) => ({
                    limit: (_n: number) => Promise.resolve(mockOwnerQueryResult.current)
                })
            })
        })
    });

    return {
        ...actual,
        accommodations: accommodationSchema.accommodations,
        venues: venueSchema.venues,
        experiences: experienceSchema.experiences,
        getDb: vi.fn(() => buildChain())
    };
});

/**
 * Mock owner-entitlement helpers (SPEC-211 Phase 1).
 * Tests control owner billing state via `mockOwnerEntitlements` and
 * `mockOwnerLimits`. This replaces the tourist-keyed quota check that lived in
 * `createAiQuotaMiddleware` before T-009.
 */
vi.mock('../../../src/middlewares/owner-entitlement', () => ({
    resolveOwnerEntitlementsForOwnerId: vi.fn(
        async () => mockOwnerEntitlements.current as string[]
    ),
    resolveOwnerLimitsForOwnerId: vi.fn(async () => mockOwnerLimits.current as Map<string, number>)
}));

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        effectiveSet: async ({ userId }: { userId: string }) => {
            effectiveSetSpy({ userId });
            const isOwner = userId === '11111111-1111-1111-1111-111111111111';
            const entitlements = new Set<string>(
                isOwner ? mockOwnerEntitlements.current : currentEntitlementsForTest.current
            );
            const limits = isOwner ? mockOwnerLimits.current : currentLimitsForTest.current;
            return {
                entitlements: {
                    get: ({ key }: { key: string }) => (entitlements.has(key) ? 1 : undefined)
                },
                limits: { get: ({ key }: { key: string }) => limits.get(key) }
            };
        }
    })
}));

// Legacy entitlement loader mock removed with the billing middleware (HOS-1416).

vi.mock('../../../src/services/ai-service.factory', () => ({
    createConfiguredAiService: vi.fn(async () => ({
        streamText: vi.fn(
            async (args: {
                feature: string;
                system?: string;
                messages: Array<{ role: string; content: string }>;
                locale: string;
                params?: { maxTokens?: number };
            }) => {
                streamTextCalls.push({
                    feature: args.feature,
                    system: args.system,
                    messages: args.messages,
                    locale: args.locale,
                    params: args.params
                });

                const deltas = nextStreamDeltas.current;
                const streamError = nextStreamError.current;
                let markDrained = (): void => {};
                const drained = new Promise<void>((resolve) => {
                    markDrained = () => {
                        resolve();
                    };
                });

                return {
                    stream: (async function* () {
                        try {
                            for (const delta of deltas) {
                                yield { delta };
                            }

                            if (streamError) {
                                throw streamError;
                            }
                        } finally {
                            markDrained();
                        }
                    })(),
                    meta: (async () => {
                        await drained;
                        return await nextMeta.current;
                    })()
                };
            }
        )
    }))
}));

vi.mock('../../../src/services/accommodation-ai-context', () => ({
    assembleAccommodationContext: vi.fn(async () => {
        if (nextContextError.current) {
            throw nextContextError.current;
        }

        return nextContextResult.current;
    })
}));

vi.mock('../../../src/services/ai-chat-persistence', () => ({
    persistChatTurn: vi.fn(() => nextPersistPromise.current)
}));

vi.mock('../../../src/lib/analytics-client', () => ({
    captureServerAnalyticsEvent: mockAnalyticsCapture
}));

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: mockApiLogger
}));

import { OpenAPIHono } from '@hono/zod-openapi';
import { recordAiUsage } from '@repo/ai-core';
import { type AnalyticsEventName, prepareAnalyticsEvent } from '@repo/analytics';
import {
    EntitlementKeyEnum,
    LimitKeyEnum,
    PermissionEnum,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REPLY_LANGUAGE_INSTRUCTIONS } from '../../../../../packages/ai-core/src/language/reply-language.js';
import { actorMiddleware } from '../../../src/middlewares/actor';
import { createErrorHandler } from '../../../src/middlewares/response';
import { protectedAiChatRoute } from '../../../src/routes/ai/protected/chat';
import { CHAT_CONTEXT_ASSEMBLERS } from '../../../src/services/ai-context';
import type { AppBindings } from '../../../src/types';

const TEST_PATH = '/test-chat';
const STREAM_PATH = `${TEST_PATH}/`;
const UNIQUE_USER_ID = '55555555-5555-4555-8555-555555555555';
/** Listing owner ID — from mockOwnerQueryResult default, distinct from UNIQUE_USER_ID. */
const OWNER_ID = '11111111-1111-1111-1111-111111111111';
const ACCOMMODATION_ID = '66666666-6666-4666-8666-666666666666';
const CONVERSATION_ID = '77777777-7777-4777-8777-777777777777';
const PII_SENTINEL = 'pii-user-message-content';

function buildTestApp(): OpenAPIHono<AppBindings> {
    const app = new OpenAPIHono<AppBindings>({ strict: false });
    app.onError(createErrorHandler());
    app.use(actorMiddleware());
    app.route(TEST_PATH, protectedAiChatRoute);
    return app;
}

function makeMockActorHeaders(
    overrides: {
        actorId?: string;
        roles?: readonly RoleEnum[];
        permissions?: PermissionEnum[];
    } = {}
): Record<string, string> {
    return {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        'user-agent': 'vitest-integration',
        'x-mock-actor-id': overrides.actorId ?? UNIQUE_USER_ID,
        'x-mock-actor-role': (overrides.roles ?? [RoleEnum.USER]).join(','),
        'x-mock-actor-permissions': JSON.stringify(overrides.permissions ?? [])
    };
}

/** Headers representing a SUPER_ADMIN actor that holds AI_SETTINGS_MANAGE. */
function makeAiAdminHeaders(overrides: { actorId?: string } = {}): Record<string, string> {
    return makeMockActorHeaders({
        actorId: overrides.actorId,
        roles: [RoleEnum.SUPER_ADMIN],
        permissions: [PermissionEnum.AI_SETTINGS_MANAGE]
    });
}

interface SseFrame {
    readonly event: string;
    readonly data: string;
}

async function readSseFrames(response: Response): Promise<SseFrame[]> {
    const reader = response.body?.getReader();
    if (!reader) {
        throw new Error('Response body is null — no SSE stream');
    }

    const decoder = new TextDecoder();
    let raw = '';

    for (;;) {
        const { done, value } = await reader.read();
        if (done) {
            break;
        }
        raw += decoder.decode(value, { stream: true });
    }

    raw += decoder.decode();

    return raw
        .split('\n\n')
        .filter((block) => block.trim() !== '')
        .map((block) => {
            const lines = block.split('\n');
            let event = '';
            let data = '';

            for (const line of lines) {
                if (line.startsWith('event: ')) {
                    event = line.slice('event: '.length).trim();
                } else if (line.startsWith('data: ')) {
                    data = line.slice('data: '.length).trim();
                }
            }

            return { event, data };
        });
}

function makeMessages(count = 1): Array<{ role: 'user' | 'assistant'; content: string }> {
    return Array.from({ length: count }, (_, index) => ({
        role: index % 2 === 0 ? 'user' : 'assistant',
        content: `${index % 2 === 0 ? 'user' : 'assistant'}-${index + 1}`
    }));
}

/**
 * Runs every captured analytics event through the real catalog validation
 * (`prepareAnalyticsEvent`), so a property the catalog rejects is caught here.
 */
function expectCapturedEventsPassCatalog(): void {
    expect(mockAnalyticsCapture.mock.calls.length).toBeGreaterThan(0);
    for (const [payload] of mockAnalyticsCapture.mock.calls) {
        expect(() =>
            prepareAnalyticsEvent({
                name: payload.name as AnalyticsEventName,
                properties: payload.properties as never
            })
        ).not.toThrow();
    }
}

describe('TEST:V5:32 POST /api/v1/protected/ai/chat — integration (SPEC-200 T-004)', () => {
    const app = buildTestApp();

    beforeEach(() => {
        getMonthlyCallCountReturn.current = 0;
        currentBillingLoadFailedForTest.current = false;
        // Tourist entitlements — formerly loaded by the retired entitlementMiddleware; AI_CHAT gate is
        // now owner-keyed (SPEC-211), but keeping this populated avoids surprises if any
        // future middleware reads `c.get('userEntitlements')`.
        currentEntitlementsForTest.current = new Set([EntitlementKeyEnum.AI_CHAT]);
        currentLimitsForTest.current = new Map([
            [LimitKeyEnum.MAX_AI_CHAT_PER_MONTH, 20],
            [LimitKeyEnum.MAX_AI_CHAT_CONSUMER_PER_MONTH, 200]
        ]);
        // Owner billing state defaults (SPEC-211 Phase 1 §7.3 — pass-through for most tests).
        mockOwnerEntitlements.current = [EntitlementKeyEnum.AI_CHAT];
        mockOwnerLimits.current = new Map([[LimitKeyEnum.MAX_AI_CHAT_PER_MONTH, 20]]);
        mockOwnerQueryResult.current = [
            {
                ownerId: '11111111-1111-1111-1111-111111111111',
                businessLines: ['food']
            }
        ];
        resolvedPromptForTest.current = 'Resolved prompt from admin/default.';
        nextContextResult.current = {
            contextBlock: '## Accommodation: Test Cabin',
            systemMessage: 'SYSTEM MESSAGE',
            accommodationName: 'Test Cabin'
        };
        nextContextError.current = null;
        featureConfigMaxTokensForTest.current = undefined;
        nextStreamDeltas.current = ['Hola', ' mundo', '!'];
        nextStreamError.current = null;
        nextMeta.current = Promise.resolve({
            usage: { promptTokens: 11, completionTokens: 7, totalTokens: 18 },
            provider: 'stub',
            model: 'stub-model',
            finishReason: 'stop'
        });
        nextPersistPromise.current = Promise.resolve({
            conversationId: '44444444-4444-4444-8444-444444444444'
        });

        streamTextCalls.length = 0;
        effectiveSetSpy.mockReset();
        mockAnalyticsCapture.mockReset();
        mockApiLogger.info.mockReset();
        mockApiLogger.warn.mockReset();
        mockApiLogger.debug.mockReset();
        mockApiLogger.error.mockReset();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it('returns 401 when no mock-actor headers are provided', async () => {
        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(401);
        expect(streamTextCalls).toHaveLength(0);
    });

    it.each([
        { entityType: 'venue' as const, key: 'manage_venue_menu', enabled: true },
        { entityType: 'venue' as const, key: 'manage_venue_menu', enabled: false },
        {
            entityType: 'experience' as const,
            key: 'manage_experience_directions',
            enabled: true
        },
        {
            entityType: 'experience' as const,
            key: 'manage_experience_directions',
            enabled: false
        }
    ])('passes resolved $entityType listing states to its context assembler', async (testCase) => {
        const assembler = vi.spyOn(CHAT_CONTEXT_ASSEMBLERS, testCase.entityType).mockResolvedValue({
            contextBlock: 'context',
            systemMessage: 'system',
            entityName: 'test listing'
        });
        mockOwnerQueryResult.current = [
            {
                ownerId: OWNER_ID,
                businessLines: testCase.entityType === 'venue' ? ['food'] : ['standard']
            }
        ];
        mockOwnerEntitlements.current = [
            EntitlementKeyEnum.AI_CHAT,
            ...(testCase.enabled ? [testCase.key] : [])
        ];
        mockOwnerLimits.current = new Map([
            [
                testCase.entityType === 'venue'
                    ? 'max_ai_chat_venue_per_month'
                    : 'max_ai_chat_experience_per_month',
                20
            ]
        ]);

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                entityType: testCase.entityType,
                entityId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(200);
        expect(assembler).toHaveBeenCalledWith(
            expect.objectContaining({
                listingSections: expect.any(Map)
            })
        );
        const resolvedStates = assembler.mock.calls[0]?.[0].listingSections;
        if (testCase.entityType === 'venue') {
            expect(resolvedStates?.get('menu')?.state).toBe(
                testCase.enabled ? 'available' : 'locked'
            );
        } else {
            expect(resolvedStates?.get('meetingPoint')?.traits.get('directions')).toBe(
                testCase.enabled ? 'available' : 'locked'
            );
        }
        expect(
            effectiveSetSpy.mock.calls.filter(([args]) => args.userId === OWNER_ID)
        ).toHaveLength(1);
        assembler.mockRestore();
    });

    it('keeps the menu absent in chat for nightlife even when the owner has manage_venue_menu', async () => {
        const assembler = vi.spyOn(CHAT_CONTEXT_ASSEMBLERS, 'venue').mockResolvedValue({
            contextBlock: 'context',
            systemMessage: 'system',
            entityName: 'test venue'
        });
        mockOwnerQueryResult.current = [{ ownerId: OWNER_ID, businessLines: ['nightlife'] }];
        mockOwnerEntitlements.current = [EntitlementKeyEnum.AI_CHAT, 'manage_venue_menu'];
        mockOwnerLimits.current = new Map([['max_ai_chat_venue_per_month', 20]]);

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                entityType: 'venue',
                entityId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(200);
        const listingSections = assembler.mock.calls[0]?.[0].listingSections;
        expect(listingSections?.get('menu')?.state).toBe('absent');
        assembler.mockRestore();
    });

    it('rejects the chat when the listing owner lacks ai_chat', async () => {
        mockOwnerEntitlements.current = [];
        mockOwnerLimits.current = new Map();

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({
            error: { code: 'ENTITLEMENT_REQUIRED', details: { entitlementKey: 'ai_chat' } }
        });
        expect(streamTextCalls).toHaveLength(0);
    });

    it("rejects the owner's chat when the monthly count reaches the effective limit", async () => {
        // SPEC-211 Phase 1: quota counted against the OWNER, not the tourist.
        // Owner limit is 20 and has already used 20 calls this month.
        mockOwnerLimits.current = new Map([[LimitKeyEnum.MAX_AI_CHAT_PER_MONTH, 20]]);
        getMonthlyCallCountReturn.current = 20;

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(403);
        expect(await res.json()).toMatchObject({
            error: {
                code: 'LIMIT_REACHED',
                details: { limitKey: 'max_ai_chat_per_month', maxAllowed: 20 }
            }
        });
        expect(streamTextCalls).toHaveLength(0);
    });

    describe('HOS-2674 I-3: owner gate refusal evaluates the threshold notice', () => {
        const ownerId = '11111111-1111-1111-1111-111111111111';
        const post = () =>
            app.request(STREAM_PATH, {
                method: 'POST',
                headers: makeMockActorHeaders(),
                body: JSON.stringify({
                    accommodationId: ACCOMMODATION_ID,
                    messages: makeMessages(1)
                })
            });

        beforeEach(() => {
            thresholdNoticeSpy.mockReset();
            thresholdNoticeSpy.mockResolvedValue({ status: 'ENQUEUED' });
        });

        afterEach(() => {
            thresholdNoticeSpy.mockReset();
            thresholdNoticeSpy.mockResolvedValue({ status: 'NONE' });
        });

        it('enqueues exactly once on an owner quota refusal and keeps the refusal unchanged', async () => {
            mockOwnerLimits.current = new Map([[LimitKeyEnum.MAX_AI_CHAT_PER_MONTH, 50]]);
            getMonthlyCallCountReturn.current = 60;

            const res = await post();

            expect(res.status).toBe(403);
            expect(await res.json()).toMatchObject({
                error: {
                    code: 'LIMIT_REACHED',
                    message: 'accommodations.aiChat.ownerLimitReached',
                    details: { limitKey: 'max_ai_chat_per_month', maxAllowed: 50 }
                }
            });
            expect(thresholdNoticeSpy).toHaveBeenCalledTimes(1);
            expect(thresholdNoticeSpy).toHaveBeenCalledWith(
                expect.objectContaining({
                    ownerId,
                    vertical: 'accommodation',
                    feature: 'chat',
                    limit: 50
                })
            );
        });

        it('does not change the refusal when the enqueue rejects', async () => {
            mockOwnerLimits.current = new Map([[LimitKeyEnum.MAX_AI_CHAT_PER_MONTH, 50]]);
            getMonthlyCallCountReturn.current = 60;
            thresholdNoticeSpy.mockRejectedValue(new Error('boom'));

            const res = await post();

            expect(res.status).toBe(403);
            expect(await res.json()).toMatchObject({
                error: { code: 'LIMIT_REACHED', message: 'accommodations.aiChat.ownerLimitReached' }
            });
            expect(thresholdNoticeSpy).toHaveBeenCalledTimes(1);
        });

        it('does not evaluate the notice on an entitlement refusal', async () => {
            mockOwnerEntitlements.current = [];

            const res = await post();

            expect(res.status).toBe(403);
            expect(thresholdNoticeSpy).not.toHaveBeenCalled();
        });
    });

    it.each([
        { entityType: 'accommodation' as const, limitKey: 'max_ai_chat_per_month' },
        { entityType: 'venue' as const, limitKey: 'max_ai_chat_venue_per_month' },
        { entityType: 'experience' as const, limitKey: 'max_ai_chat_experience_per_month' }
    ])('HOS-2076: the owner LIMIT_REACHED message for $entityType does not name the listing type', async ({
        entityType,
        limitKey
    }) => {
        mockOwnerQueryResult.current = [{ ownerId: OWNER_ID, businessLines: ['standard'] }];
        mockOwnerLimits.current = new Map([[limitKey, 20]]);
        getMonthlyCallCountReturn.current = 20;

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                entityType,
                entityId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(403);
        const body = (await res.json()) as {
            error: { code: string; message: string; details?: { limitKey?: string } };
        };
        expect(body.error.code).toBe('LIMIT_REACHED');
        expect(body.error.message).not.toMatch(/alojamiento/i);
        // HOS-2674 AC-5.1/AC-5.4: a translatable key, shared by the three verticals.
        expect(body.error.message).toBe('accommodations.aiChat.ownerLimitReached');
        expect(body.error.details?.limitKey).toBe(limitKey);
    });

    it('returns 400 VALIDATION_ERROR when messages exceed the 20-message cap', async () => {
        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(21)
            })
        });

        expect(res.status).toBe(400);
        const body = (await res.json()) as { error: { code: string } };
        expect(body.error.code).toBe('VALIDATION_ERROR');
        expect(streamTextCalls).toHaveLength(0);
    });

    it('returns 404 pre-stream when context assembly throws NOT_FOUND', async () => {
        nextContextError.current = new ServiceError(
            ServiceErrorCode.NOT_FOUND,
            'Accommodation not found'
        );

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(404);
        expect(streamTextCalls).toHaveLength(0);
    });

    it('streams token frames and a final done frame for a valid request', async () => {
        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1),
                locale: 'en'
            })
        });

        expect(res.status).toBe(200);
        expect(res.headers.get('content-type') ?? '').toContain('text/event-stream');

        const frames = await readSseFrames(res);
        const tokenFrames = frames.filter((frame) => frame.event === 'token');
        const doneFrames = frames.filter((frame) => frame.event === 'done');

        expect(tokenFrames).toHaveLength(3);
        expect(JSON.parse(tokenFrames[0]?.data ?? '{}')).toEqual({ delta: 'Hola' });
        expect(JSON.parse(tokenFrames[1]?.data ?? '{}')).toEqual({ delta: ' mundo' });
        expect(JSON.parse(tokenFrames[2]?.data ?? '{}')).toEqual({ delta: '!' });

        expect(doneFrames).toHaveLength(1);
        expect(JSON.parse(doneFrames[0]?.data ?? '{}')).toMatchObject({
            provider: 'stub',
            model: 'stub-model',
            finishReason: 'stop',
            conversationId: '44444444-4444-4444-8444-444444444444'
        });
    });

    it('persists the guarded venue answer and leaves an accommodation answer unchanged', async () => {
        const { persistChatTurn } = await import('../../../src/services/ai-chat-persistence');
        vi.spyOn(CHAT_CONTEXT_ASSEMBLERS, 'venue').mockResolvedValue({
            contextBlock: 'venue context',
            systemMessage: 'venue system',
            entityName: 'Test Venue'
        });
        const venueMessage = '¿tengo 2 hijos, pueden entrar?';
        nextStreamDeltas.current = ['Sí, pueden venir.'];
        mockOwnerLimits.current = new Map([['max_ai_chat_venue_per_month', 20]]);

        const venueResponse = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                entityType: 'venue',
                entityId: ACCOMMODATION_ID,
                messages: [{ role: 'user', content: venueMessage }],
                locale: 'es'
            })
        });
        expect(venueResponse.status).toBe(200);
        const venueFrames = await readSseFrames(venueResponse);
        const venueText = venueFrames
            .filter((frame) => frame.event === 'token')
            .map((frame) => JSON.parse(frame.data) as { delta: string })
            .map(({ delta }) => delta)
            .join('');
        expect(venueText).toBe('Depende del horario: pueden venir.');
        expect(vi.mocked(persistChatTurn)).toHaveBeenLastCalledWith(
            expect.objectContaining({ assistantMessage: venueText, userMessage: venueMessage })
        );

        nextStreamDeltas.current = ['Sí, tiene desayuno.'];
        mockOwnerLimits.current = new Map([['max_ai_chat_per_month', 20]]);
        const accommodationResponse = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: [{ role: 'user', content: '¿Puedo ir con mi hijo?' }],
                locale: 'es'
            })
        });
        expect(accommodationResponse.status).toBe(200);
        const accommodationFrames = await readSseFrames(accommodationResponse);
        const accommodationText = accommodationFrames
            .filter((frame) => frame.event === 'token')
            .map((frame) => JSON.parse(frame.data) as { delta: string })
            .map(({ delta }) => delta)
            .join('');
        expect(accommodationText).toBe('Sí, tiene desayuno.');
        expect(vi.mocked(persistChatTurn)).toHaveBeenLastCalledWith(
            expect.objectContaining({ assistantMessage: accommodationText })
        );
    });

    it('does NOT emit any debug SSE event to a tourist caller (no system-prompt / context leak — FIX 1)', async () => {
        // Tourist actor: RoleEnum.USER, empty permissions array — no AI_SETTINGS_MANAGE.
        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders({ roles: [RoleEnum.USER], permissions: [] }),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(200);

        const frames = await readSseFrames(res);
        // No `debug` frame must be emitted to a non-admin caller.
        expect(frames.filter((frame) => frame.event === 'debug')).toHaveLength(0);
        // The system prompt and context block must never appear in any frame payload.
        const serialized = JSON.stringify(frames);
        expect(serialized).not.toContain('SYSTEM MESSAGE');
        expect(serialized).not.toContain('## Accommodation: Test Cabin');
    });

    it('emits a debug SSE frame containing system prompt and context when actor holds AI_SETTINGS_MANAGE', async () => {
        // Admin actor: holds AI_SETTINGS_MANAGE — should receive the debug frame.
        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeAiAdminHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(200);
        expect(res.headers.get('content-type') ?? '').toContain('text/event-stream');

        const frames = await readSseFrames(res);

        // Exactly one debug frame must be present.
        const debugFrames = frames.filter((frame) => frame.event === 'debug');
        expect(debugFrames).toHaveLength(1);

        // The debug payload must carry the expected inspection fields.
        // HOS-400 generalized the route to dispatch by `entityType`, so the
        // debug frame now carries the vertical-agnostic `entityId` — not the
        // accommodation-only `accommodationId` it used to.
        const debugPayload = JSON.parse(debugFrames[0]?.data ?? '{}') as Record<string, unknown>;
        expect(debugPayload).toMatchObject({
            contextBlock: '## Accommodation: Test Cabin',
            resolvedPrompt: 'Resolved prompt from admin/default.',
            systemMessage: 'SYSTEM MESSAGE',
            feature: 'chat',
            entityId: ACCOMMODATION_ID
        });

        // The debug frame must appear BEFORE any token frames (factory contract).
        const debugIndex = frames.findIndex((frame) => frame.event === 'debug');
        const firstTokenIndex = frames.findIndex((frame) => frame.event === 'token');
        expect(debugIndex).toBeLessThan(firstTokenIndex);

        // Token and done frames must still be present (stream not disrupted).
        expect(frames.filter((frame) => frame.event === 'token')).toHaveLength(3);
        expect(frames.filter((frame) => frame.event === 'done')).toHaveLength(1);
    });

    it('applies the default output token cap when feature config has no maxTokens (FIX 3)', async () => {
        featureConfigMaxTokensForTest.current = undefined;

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(200);
        await readSseFrames(res);

        expect(streamTextCalls).toHaveLength(1);
        // Falls back to the sane default constant (1024) when config is absent.
        expect(streamTextCalls[0]?.params?.maxTokens).toBe(1024);
    });

    it('prefers the resolved feature-config maxTokens over the default (FIX 3)', async () => {
        featureConfigMaxTokensForTest.current = 256;

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(200);
        await readSseFrames(res);

        expect(streamTextCalls).toHaveLength(1);
        // The admin-configured cap wins over the default.
        expect(streamTextCalls[0]?.params?.maxTokens).toBe(256);
    });

    it('passes the system message via `system` (not a role:"system" message) and defaults locale to es when omitted', async () => {
        await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: [{ role: 'user', content: '¿Tiene wifi?' }]
            })
        });

        expect(streamTextCalls).toHaveLength(1);
        const call = streamTextCalls[0];
        expect(call?.feature).toBe('chat');
        expect(call?.locale).toBe('es');
        // HOS-2095: a confidently Spanish message gets the explicit line appended.
        expect(call?.system).toBe(`SYSTEM MESSAGE\n${REPLY_LANGUAGE_INSTRUCTIONS.es}`);
        expect(call?.messages).toEqual([{ role: 'user', content: '¿Tiene wifi?' }]);
        expect(call?.messages.some((m) => m.role === 'system')).toBe(false);
    });

    it('forwards multi-turn history and persists the last user turn with the existing conversationId', async () => {
        const messages = [
            { role: 'user' as const, content: 'Hola' },
            { role: 'assistant' as const, content: 'Hola, ¿en qué te ayudo?' },
            { role: 'user' as const, content: '¿Tiene pileta?' }
        ];

        const { persistChatTurn } = await import('../../../src/services/ai-chat-persistence');

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                conversationId: CONVERSATION_ID,
                messages,
                locale: 'pt'
            })
        });

        expect(res.status).toBe(200);
        await readSseFrames(res);

        expect(streamTextCalls).toHaveLength(1);
        const call = streamTextCalls[0];
        // HOS-2095: the LATEST user message decides (Spanish), not the page locale (pt).
        expect(call?.system).toBe(`SYSTEM MESSAGE\n${REPLY_LANGUAGE_INSTRUCTIONS.es}`);
        expect(call?.messages).toEqual(messages);
        expect(call?.messages.some((m) => m.role === 'system')).toBe(false);
        expect(call?.locale).toBe('pt');

        // HOS-400: `persistChatTurn` is called with the vertical-agnostic
        // `entityType`/`entityId` pair, not the accommodation-only
        // `accommodationId` the REQUEST body still accepts as a legacy alias
        // (see `resolveAiChatTarget` — the request shape is unchanged).
        expect(vi.mocked(persistChatTurn)).toHaveBeenCalledWith(
            expect.objectContaining({
                entityType: 'accommodation',
                entityId: ACCOMMODATION_ID,
                conversationId: CONVERSATION_ID,
                userMessage: '¿Tiene pileta?',
                assistantMessage: 'Hola mundo!',
                userId: UNIQUE_USER_ID
            })
        );
    });

    describe('HOS-2095 — explicit reply language from the latest message', () => {
        const send = async (
            messages: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>,
            locale = 'es'
        ) => {
            const res = await app.request(STREAM_PATH, {
                method: 'POST',
                headers: makeMockActorHeaders(),
                body: JSON.stringify({ accommodationId: ACCOMMODATION_ID, messages, locale })
            });
            expect(res.status).toBe(200);
            await readSseFrames(res);
            expect(streamTextCalls).toHaveLength(1);
            return streamTextCalls[0]?.system ?? '';
        };

        it('appends "Reply in English." as the LAST line for an English question on a Spanish page', async () => {
            const system = await send([{ role: 'user', content: 'Hi! Is breakfast included?' }]);
            expect(system).toBe(`SYSTEM MESSAGE\n${REPLY_LANGUAGE_INSTRUCTIONS.en}`);
            expect(system.split('\n').at(-1)).toContain('Reply in English.');
        });

        it('appends the Portuguese line for a Portuguese question', async () => {
            const system = await send([{ role: 'user', content: 'oi, aceita cachorro?' }]);
            expect(system.split('\n').at(-1)).toBe(REPLY_LANGUAGE_INSTRUCTIONS.pt);
        });

        it('decides on the latest user turn, not on earlier Spanish turns', async () => {
            const system = await send([
                { role: 'user', content: 'Hola, tienen pileta?' },
                { role: 'assistant', content: 'Sí, el lugar tiene pileta.' },
                { role: 'user', content: 'Great, do you allow dogs?' }
            ]);
            expect(system.split('\n').at(-1)).toBe(REPLY_LANGUAGE_INSTRUCTIONS.en);
        });

        it('never takes the language from an assistant turn when there is no user turn (review M3)', async () => {
            const system = await send([
                {
                    role: 'assistant',
                    content: 'Hi! Breakfast is included in every stay, ask me anything.'
                }
            ]);
            expect(system).toBe('SYSTEM MESSAGE');
        });

        it('leaves the system message untouched when the message is too short to decide', async () => {
            const system = await send([{ role: 'user', content: 'ok' }], 'en');
            expect(system).toBe('SYSTEM MESSAGE');
        });
    });

    it('emits SSE error and no done when the stream ends with MODERATION_BLOCKED', async () => {
        const { AiEngineError } = await import('@repo/ai-core');
        nextStreamDeltas.current = ['Parcial'];
        nextStreamError.current = new AiEngineError('MODERATION_BLOCKED', 'flagged');

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(200);

        const frames = await readSseFrames(res);
        expect(frames.filter((frame) => frame.event === 'token')).toHaveLength(1);
        expect(frames.filter((frame) => frame.event === 'done')).toHaveLength(0);

        const errorFrames = frames.filter((frame) => frame.event === 'error');
        expect(errorFrames).toHaveLength(1);
        expect(JSON.parse(errorFrames[0]?.data ?? '{}')).toMatchObject({
            code: 'MODERATION_BLOCKED'
        });
        const blocked = mockAnalyticsCapture.mock.calls
            .map((call) => call[0])
            .find((payload) => payload?.name === 'ai_chat_moderation_blocked');
        expect(blocked?.properties).toEqual({
            accommodation_id: ACCOMMODATION_ID,
            locale: 'es'
        });
        expectCapturedEventsPassCatalog();
    });

    it('still emits done without conversationId when persistence rejects, and logs apiLogger.error', async () => {
        nextPersistPromise.current = Promise.reject(new Error('db down'));

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(200);

        const frames = await readSseFrames(res);
        const doneData = JSON.parse(frames.find((frame) => frame.event === 'done')?.data ?? '{}');
        expect(doneData).not.toHaveProperty('conversationId');
        expect(mockApiLogger.error).toHaveBeenCalledTimes(1);
    });

    it('still emits done without conversationId when persistence times out, and logs apiLogger.warn', async () => {
        nextPersistPromise.current = new Promise<{ conversationId: string }>(() => {});

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(res.status).toBe(200);

        const frames = await readSseFrames(res);
        const doneData = JSON.parse(frames.find((frame) => frame.event === 'done')?.data ?? '{}');
        expect(doneData).not.toHaveProperty('conversationId');
        expect(mockApiLogger.warn).toHaveBeenCalledTimes(1);
    });

    it('captures opened, sent, completed, and cap-reached events with no PII in properties', async () => {
        const messages = makeMessages(20).map((message, index) =>
            index === 18 ? { ...message, content: PII_SENTINEL } : message
        );

        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders({ actorId: UNIQUE_USER_ID }),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages,
                locale: 'es'
            })
        });

        expect(res.status).toBe(200);
        await readSseFrames(res);

        const events = mockAnalyticsCapture.mock.calls.map((call) => call[0]?.name);
        expect(events).toContain('ai_chat_message_sent');
        expect(events).toContain('ai_chat_response_completed');
        expect(events).toContain('ai_chat_cap_reached');
        expect(events).not.toContain('ai_chat_opened');

        // HOS-2119 T-024: catalog property names (snake_case, messages_count)
        expect(mockAnalyticsCapture).toHaveBeenCalledWith(
            expect.objectContaining({
                distinctId: UNIQUE_USER_ID,
                name: 'ai_chat_message_sent',
                properties: expect.objectContaining({
                    accommodation_id: ACCOMMODATION_ID,
                    messages_count: 20,
                    locale: 'es'
                })
            })
        );
        const sentPayload = mockAnalyticsCapture.mock.calls
            .map((call) => call[0])
            .find((payload) => payload?.name === 'ai_chat_message_sent');
        expect(sentPayload?.properties).not.toHaveProperty('message_count');
        expect(sentPayload?.properties).not.toHaveProperty('messageCount');

        expect(Object.keys(sentPayload?.properties ?? {}).sort()).toEqual([
            'accommodation_id',
            'locale',
            'messages_count'
        ]);
        const completedPayload = mockAnalyticsCapture.mock.calls
            .map((call) => call[0])
            .find((payload) => payload?.name === 'ai_chat_response_completed');
        expect(completedPayload?.properties).toEqual({
            accommodation_id: ACCOMMODATION_ID,
            locale: 'es',
            provider: 'stub',
            model: 'stub-model',
            prompt_tokens: 11,
            completion_tokens: 7
        });
        expect(Object.keys(completedPayload?.properties ?? {}).sort()).toEqual([
            'accommodation_id',
            'completion_tokens',
            'locale',
            'model',
            'prompt_tokens',
            'provider'
        ]);
        expectCapturedEventsPassCatalog();

        for (const [payload] of mockAnalyticsCapture.mock.calls) {
            const serialized = JSON.stringify(payload);
            expect(serialized).not.toContain(PII_SENTINEL);
            expect(serialized).not.toContain('SYSTEM MESSAGE');
        }
    });

    it('attaches the visitor (cf-connecting-ip + user-agent) to every emitted event, including the post-response one (HOS-2119 T-072)', async () => {
        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: {
                ...makeMockActorHeaders({ actorId: UNIQUE_USER_ID }),
                'cf-connecting-ip': '203.0.113.7',
                'user-agent': 'VisitorBrowser/9.0'
            },
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(20),
                locale: 'es'
            })
        });
        expect(res.status).toBe(200);
        await readSseFrames(res);

        const payloads = mockAnalyticsCapture.mock.calls.map((call) => call[0]);
        const names = payloads.map((payload) => payload?.name);
        expect(names).toContain('ai_chat_message_sent');
        expect(names).toContain('ai_chat_response_completed');
        expect(names).toContain('ai_chat_cap_reached');
        for (const payload of payloads) {
            expect(payload?.visitor).toEqual({
                ip: '203.0.113.7',
                userAgent: 'VisitorBrowser/9.0'
            });
        }
    });

    it('omits the visitor property when the request has no visitor IP header (HOS-2119 T-072)', async () => {
        const res = await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders({ actorId: UNIQUE_USER_ID }),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(20),
                locale: 'es'
            })
        });
        expect(res.status).toBe(200);
        await readSseFrames(res);

        expect(mockAnalyticsCapture.mock.calls.length).toBeGreaterThan(0);
        for (const [payload] of mockAnalyticsCapture.mock.calls) {
            expect(payload).not.toHaveProperty('visitor');
        }
    });

    it('captures ai_chat_opened on the first-turn request only', async () => {
        await app.request(STREAM_PATH, {
            method: 'POST',
            headers: makeMockActorHeaders(),
            body: JSON.stringify({
                accommodationId: ACCOMMODATION_ID,
                messages: makeMessages(1)
            })
        });

        expect(mockAnalyticsCapture).toHaveBeenCalledWith(
            expect.objectContaining({ name: 'ai_chat_opened' })
        );
    });

    // =========================================================================
    // SPEC-283 — consumer-side chat quota gate
    //
    // These tests verify the second inline gate added by SPEC-283: the
    // REQUESTING user's own MAX_AI_CHAT_CONSUMER_PER_MONTH limit loaded from
    // context (formerly injected by the retired entitlementMiddleware → currentLimitsForTest here).
    //
    // Each test sets the owner side to PASS (owner has AI_CHAT entitlement +
    // quota with headroom) so the consumer path is isolated. The two gates
    // use DISTINCT user-facing copy:
    //   owner-side block  → 'accommodations.aiChat.unavailable'
    //   consumer-side block → 'accommodations.aiChat.consumerLimitReached'
    // =========================================================================

    describe('SPEC-283 — consumer-side chat quota gate', () => {
        it('rejects a listing whose owner lacks ai_chat before checking consumer quota', async () => {
            mockOwnerEntitlements.current = [];
            // Consumer has headroom — irrelevant; owner gate fires first.
            currentLimitsForTest.current = new Map([
                [LimitKeyEnum.MAX_AI_CHAT_CONSUMER_PER_MONTH, 200]
            ]);

            const res = await app.request(STREAM_PATH, {
                method: 'POST',
                headers: makeMockActorHeaders(),
                body: JSON.stringify({
                    accommodationId: ACCOMMODATION_ID,
                    messages: makeMessages(1)
                })
            });

            expect(res.status).toBe(403);
            expect(await res.json()).toMatchObject({
                error: { code: 'ENTITLEMENT_REQUIRED', details: { entitlementKey: 'ai_chat' } }
            });
            expect(streamTextCalls).toHaveLength(0);
        });

        it('rejects when the consumer monthly count reaches the effective limit', async () => {
            // Owner passes: limit 300, usage 200 (200 < 300 → passes).
            mockOwnerLimits.current = new Map([[LimitKeyEnum.MAX_AI_CHAT_PER_MONTH, 300]]);
            getMonthlyCallCountReturn.current = 200;
            // Consumer limit 200, usage 200 → 200 >= 200 → blocked.
            currentLimitsForTest.current = new Map([
                [LimitKeyEnum.MAX_AI_CHAT_CONSUMER_PER_MONTH, 200]
            ]);

            // Explicit actorId so the assertion below can prove the consumer gate
            // counted against actor.id (UNIQUE_USER_ID), not the owner (OWNER_ID).
            const res = await app.request(STREAM_PATH, {
                method: 'POST',
                headers: makeMockActorHeaders({ actorId: UNIQUE_USER_ID }),
                body: JSON.stringify({
                    accommodationId: ACCOMMODATION_ID,
                    messages: makeMessages(1)
                })
            });

            expect(res.status).toBe(403);
            expect(await res.json()).toMatchObject({
                error: {
                    code: 'LIMIT_REACHED',
                    message: 'accommodations.aiChat.consumerLimitReached',
                    details: { limitKey: 'max_ai_chat_consumer_per_month', maxAllowed: 200 }
                }
            });
            expect(streamTextCalls).toHaveLength(0);
        });

        it('200 SSE stream proceeds when both owner and consumer have headroom', async () => {
            // Owner: limit 20 (default), usage 10 (10 < 20 → passes).
            getMonthlyCallCountReturn.current = 10;
            // Consumer: limit 200, usage 10 (10 < 200 → passes).
            currentLimitsForTest.current = new Map([
                [LimitKeyEnum.MAX_AI_CHAT_CONSUMER_PER_MONTH, 200]
            ]);

            const res = await app.request(STREAM_PATH, {
                method: 'POST',
                headers: makeMockActorHeaders(),
                body: JSON.stringify({
                    accommodationId: ACCOMMODATION_ID,
                    messages: makeMessages(1)
                })
            });

            expect(res.status).toBe(200);
            const frames = await readSseFrames(res);
            expect(frames.filter((f) => f.event === 'done')).toHaveLength(1);
        });

        it('rejects when the consumer limit is zero', async () => {
            currentLimitsForTest.current = new Map([
                [LimitKeyEnum.MAX_AI_CHAT_CONSUMER_PER_MONTH, 0]
            ]);

            const res = await app.request(STREAM_PATH, {
                method: 'POST',
                headers: makeMockActorHeaders(),
                body: JSON.stringify({
                    accommodationId: ACCOMMODATION_ID,
                    messages: makeMessages(1)
                })
            });

            expect(res.status).toBe(403);
            expect(await res.json()).toMatchObject({
                error: {
                    code: 'LIMIT_REACHED',
                    details: { limitKey: 'max_ai_chat_consumer_per_month', maxAllowed: 0 }
                }
            });
            expect(streamTextCalls).toHaveLength(0);
        });

        it('treats an absent consumer limit as zero', async () => {
            currentLimitsForTest.current = new Map([[LimitKeyEnum.MAX_AI_CHAT_PER_MONTH, 20]]);

            const res = await app.request(STREAM_PATH, {
                method: 'POST',
                headers: makeMockActorHeaders(),
                body: JSON.stringify({
                    accommodationId: ACCOMMODATION_ID,
                    messages: makeMessages(1)
                })
            });

            expect(res.status).toBe(403);
            expect(await res.json()).toMatchObject({
                error: { code: 'LIMIT_REACHED', details: { maxAllowed: 0 } }
            });
        });

        it('successful chat records ONE usage row: owner pays, consumer rides on it — HOS-2095', async () => {
            // Both owner and consumer have explicit headroom.
            currentLimitsForTest.current = new Map([
                [LimitKeyEnum.MAX_AI_CHAT_CONSUMER_PER_MONTH, 200]
            ]);

            const res = await app.request(STREAM_PATH, {
                method: 'POST',
                headers: makeMockActorHeaders({ actorId: UNIQUE_USER_ID }),
                body: JSON.stringify({
                    accommodationId: ACCOMMODATION_ID,
                    messages: makeMessages(1)
                })
            });

            expect(res.status).toBe(200);
            // Drain so augmentedMeta settles and the recordAiUsage call completes.
            await readSseFrames(res);

            const mockedRecord = vi.mocked(recordAiUsage);
            // HOS-2095: exactly one row per request. The owner bears the cost
            // (`userId`, owner quota) and the tourist is `consumerUserId`
            // (consumer quota) — no second, full-cost consumer row.
            expect(mockedRecord).toHaveBeenCalledTimes(1);
            const [onlyCall] = mockedRecord.mock.calls;
            expect(onlyCall?.[0].userId).toBe(OWNER_ID);
            expect(onlyCall?.[0].consumerUserId).toBe(UNIQUE_USER_ID);
            expect(onlyCall?.[0].feature).toBe('chat');
            expect(onlyCall?.[0].status).toBe('success');

            // Sanity: the two IDs are different so the assertions above are not aliased.
            expect(UNIQUE_USER_ID).not.toBe(OWNER_ID);
        });
    });
});
