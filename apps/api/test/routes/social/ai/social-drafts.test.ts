/**
 * Integration tests for POST /api/v1/ai/social/drafts — SPEC-254 T-029.
 *
 * Tests:
 *  - missing api-key → 401 (real middleware, minimal Hono app)
 *  - invalid api-key → 401 (real middleware, minimal Hono app)
 *  - missing operator_pin → 403 (handler-level, captured handler)
 *  - invalid operator_pin → 403 (handler-level, captured handler)
 *  - duplicate draftId → 409 (service returns CONFLICT)
 *  - zero valid targets → 422 (service returns ZERO_VALID_TARGETS)
 *  - happy path → 201 (service returns SUCCESS)
 *  - internal error → 500 (service returns INTERNAL_ERROR)
 *
 * Pattern:
 *  - Mock `createApiKeyRoute` to capture the raw handler (skip auth middleware
 *    for handler-level tests).
 *  - Mock `@repo/service-core` to inject a controllable `SocialDraftIngestionService`.
 *  - Auth 401 scenarios use a minimal Hono app with the real `apiKeyMiddleware`.
 *  - A minimal `ctx` mock provides `.json()` and `.get()` for handler-level tests.
 *
 * @module test/routes/social/ai/social-drafts
 * @see SPEC-254 T-029
 */

import { Hono } from 'hono';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Type helpers
// ---------------------------------------------------------------------------

type CapturedHandler = (
    ctx: unknown,
    params?: Record<string, unknown>,
    body?: Record<string, unknown>,
    query?: Record<string, unknown>
) => Promise<unknown>;

// ---------------------------------------------------------------------------
// Hoisted refs
// ---------------------------------------------------------------------------

const { capturedHandlers, capturedMiddlewares } = vi.hoisted(() => ({
    capturedHandlers: new Map<string, CapturedHandler>(),
    // HOS-425: the operator-PIN gate moved out of the handler and into a route
    // middleware, so that a caller without the PIN is refused BEFORE the body
    // is validated and cannot read schema errors. Capturing it keeps the six
    // PIN cases below testing the thing that now decides them.
    capturedMiddlewares: new Map<string, unknown[]>()
}));

// ---------------------------------------------------------------------------
// Service mock (controllable ingestDraft)
// ---------------------------------------------------------------------------

const { mockIngestDraft, IngestionServiceMock, ImagePipelineMock, mockGetMediaProvider } =
    vi.hoisted(() => ({
        mockIngestDraft: vi.fn(),
        IngestionServiceMock: vi.fn().mockImplementation(function () {
            return {
                ingestDraft: mockIngestDraft
            };
        }),
        ImagePipelineMock: vi.fn().mockImplementation(function () {
            return { kind: 'image-pipeline' };
        }),
        mockGetMediaProvider: vi.fn()
    }));

vi.mock('@repo/service-core', () => ({
    SocialDraftIngestionService: IngestionServiceMock,
    SocialImagePipelineService: ImagePipelineMock
}));

vi.mock('../../../../src/services/media', () => ({
    getMediaProvider: mockGetMediaProvider
}));

// ---------------------------------------------------------------------------
// Vault mock — the route now reads the operator PIN from the social
// credentials vault (HOS-64 T-021) instead of env.HOSPEDA_OPERATOR_PIN.
// ---------------------------------------------------------------------------

const { mockGetDecryptedSocialCredential } = vi.hoisted(() => ({
    mockGetDecryptedSocialCredential: vi.fn()
}));

vi.mock('../../../../src/services/social-credential-vault.service.js', () => ({
    getDecryptedSocialCredential: mockGetDecryptedSocialCredential
}));

// ---------------------------------------------------------------------------
// Route factory mock (capture handler, skip real middleware setup)
// ---------------------------------------------------------------------------

vi.mock('../../../../src/utils/route-factory-tiered', () => ({
    createApiKeyRoute: vi.fn(
        (config: {
            path: string;
            handler: CapturedHandler;
            options?: { middlewares?: unknown[] };
        }) => {
            capturedHandlers.set(config.path, config.handler);
            capturedMiddlewares.set(config.path, config.options?.middlewares ?? []);
            return config.handler;
        }
    )
}));

// ---------------------------------------------------------------------------
// Env mock — the x-hospeda-ai-key check still reads env (T-023 migrates that
// one); the operator PIN no longer does (see the vault mock above).
// ---------------------------------------------------------------------------

const TEST_PIN = 'test-pin-1234';
const TEST_AI_KEY = 'test-ai-secret-key';

vi.mock('../../../../src/utils/env', () => ({
    env: {
        HOSPEDA_AI_SOCIAL_KEY: TEST_AI_KEY
    }
}));

// ---------------------------------------------------------------------------
// Minimal context mock factory
// ---------------------------------------------------------------------------

/**
 * Creates a minimal Hono-like context mock.
 * `.json(body, status)` records the call and returns a sentinel object.
 * `.get('actor')` returns a synthetic GPT actor so getActorFromContext succeeds.
 */
function buildCtxMock() {
    const calls: Array<{ body: unknown; status: number }> = [];

    const ctx = {
        _calls: calls,
        /** Only the PIN middleware reads this; the handler is handed a parsed body. */
        req: { json: async () => ({}) as unknown },
        json(body: unknown, status = 200) {
            calls.push({ body, status });
            // Return a sentinel that the handler returns; the test reads `ctx._calls`
            return { __jsonResponse: true, body, status };
        },
        get(key: string) {
            if (key === 'actor') {
                return { id: 'gpt-action', name: 'Custom GPT Social Action', role: 'SYSTEM' };
            }
            return undefined;
        }
    };

    return ctx;
}

// ---------------------------------------------------------------------------
// Request body fixtures
// ---------------------------------------------------------------------------

const VALID_BODY: Record<string, unknown> = {
    operatorPin: TEST_PIN,
    draftId: 'draft-uuid-001',
    title: 'Test Social Post',
    captionBase: 'This is a test caption for social media.',
    targets: [{ platform: 'INSTAGRAM', publishFormat: 'FEED_POST' }]
};

const SUCCESS_RESULT = {
    code: 'SUCCESS' as const,
    data: {
        postId: 'post-uuid-001',
        draftId: 'draft-uuid-001',
        status: 'NEEDS_REVIEW' as const,
        approvalStatus: 'PENDING' as const,
        targetsCreated: 1,
        assetStatus: 'none' as const,
        warnings: []
    }
};

const CONFLICT_RESULT = {
    code: 'CONFLICT' as const,
    error: { message: 'Draft with this ID already exists: draft-uuid-001' }
};

const ZERO_TARGETS_RESULT = {
    code: 'ZERO_VALID_TARGETS' as const,
    error: {
        message: 'All requested targets are invalid',
        warnings: [{ field: 'targets[0]', message: 'Platform format not found or disabled' }]
    }
};

const INTERNAL_ERROR_RESULT = {
    code: 'INTERNAL_ERROR' as const,
    error: { message: 'Unexpected database failure' }
};

const HASHTAG_LIMIT_EXCEEDED_RESULT = {
    code: 'HASHTAG_LIMIT_EXCEEDED' as const,
    error: {
        message: 'Draft exceeds the configured hashtag limit for one or more target platforms',
        violations: [{ platform: 'X', count: 6, max: 5, excessBy: 1 }]
    }
};

// ---------------------------------------------------------------------------
// Test setup
// ---------------------------------------------------------------------------

let draftsHandler: CapturedHandler | undefined;
/** The operator-PIN gate, which HOS-425 moved from the handler to a middleware. */
let pinMiddleware:
    | ((ctx: unknown, next: () => Promise<void>) => Promise<unknown> | unknown)
    | undefined;

// The route module is evaluated ONCE: it only registers its handler/middlewares
// through the mocked factory and reads every dependency (vault, media provider,
// services) at call time, so re-importing it per test only repeated the heavy
// import chain.
beforeAll(async () => {
    await import('../../../../src/routes/ai/social/drafts');
    draftsHandler = capturedHandlers.get('/');
    pinMiddleware = (capturedMiddlewares.get('/') ?? [])[0] as typeof pinMiddleware;
});

beforeEach(() => {
    vi.clearAllMocks();

    // Default: a media provider IS configured, so the route should build and
    // inject a SocialImagePipelineService. Individual tests override as needed.
    mockGetMediaProvider.mockReturnValue({ upload: vi.fn() });

    // Default: the vault has an active operator_pin credential matching TEST_PIN.
    mockGetDecryptedSocialCredential.mockResolvedValue({
        data: { key: 'operator_pin', plaintext: TEST_PIN }
    });
});

// ---------------------------------------------------------------------------
// Tests — Auth gating (401 via real middleware)
// ---------------------------------------------------------------------------

describe('POST /api/v1/ai/social/drafts', () => {
    describe('auth gating — api-key middleware behaviour', () => {
        it('should return 401 when x-hospeda-ai-key header is missing', async () => {
            const { apiKeyMiddleware } = await import('../../../../src/middlewares/api-key');
            const miniApp = new Hono();
            miniApp.use(
                '*',
                apiKeyMiddleware({
                    headerName: 'x-hospeda-ai-key',
                    getExpectedKey: () => TEST_AI_KEY,
                    actor: { id: 'gpt-action', name: 'Custom GPT Social Action' }
                })
            );
            miniApp.post('/', (c) => c.json({ ok: true }));

            const res = await miniApp.request('/', { method: 'POST' });
            expect(res.status).toBe(401);
            const body = await res.json();
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('UNAUTHORIZED');
        });

        it('should return 401 when x-hospeda-ai-key has wrong value', async () => {
            const { apiKeyMiddleware } = await import('../../../../src/middlewares/api-key');
            const miniApp = new Hono();
            miniApp.use(
                '*',
                apiKeyMiddleware({
                    headerName: 'x-hospeda-ai-key',
                    getExpectedKey: () => TEST_AI_KEY,
                    actor: { id: 'gpt-action', name: 'Custom GPT Social Action' }
                })
            );
            miniApp.post('/', (c) => c.json({ ok: true }));

            const res = await miniApp.request('/', {
                method: 'POST',
                headers: { 'x-hospeda-ai-key': 'wrong-value' }
            });
            expect(res.status).toBe(401);
            const body = await res.json();
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('UNAUTHORIZED');
        });

        it('should return 401 when env key is not configured (fail-closed)', async () => {
            const { apiKeyMiddleware } = await import('../../../../src/middlewares/api-key');
            const miniApp = new Hono();
            miniApp.use(
                '*',
                apiKeyMiddleware({
                    headerName: 'x-hospeda-ai-key',
                    getExpectedKey: () => undefined, // not configured
                    actor: { id: 'gpt-action', name: 'Custom GPT Social Action' }
                })
            );
            miniApp.post('/', (c) => c.json({ ok: true }));

            const res = await miniApp.request('/', {
                method: 'POST',
                headers: { 'x-hospeda-ai-key': 'any-key' }
            });
            expect(res.status).toBe(401);
        });
    });

    // -------------------------------------------------------------------------
    // Tests — Operator PIN validation (403, in the route MIDDLEWARE)
    //
    // These used to drive the handler directly, because the PIN was checked
    // there. HOS-425 moved the check into a route middleware so it runs BEFORE
    // the OpenAPI request validator: while it sat in the handler, a caller with
    // the API key but no PIN received the body's validation errors first —
    // `details[].field` and all — and the 403 only if the body happened to be
    // well-formed. The cases are unchanged; what decides them moved, so the
    // tests moved with it.
    // -------------------------------------------------------------------------

    describe('operator PIN validation (route middleware)', () => {
        /**
         * Runs the gate over one body.
         *
         * @returns the recorded `ctx.json` calls and whether the chain continued
         */
        const runGate = async (body: unknown) => {
            const ctx = buildCtxMock();
            ctx.req.json = async () => body;
            const next = vi.fn(async () => {});

            await pinMiddleware!(ctx, next);

            return { ctx, next };
        };

        /** Every rejection looks the same from outside: 403 FORBIDDEN, chain stopped. */
        const expectRefused = (
            ctx: ReturnType<typeof buildCtxMock>,
            next: { mock: { calls: unknown[] } }
        ) => {
            expect(ctx._calls).toHaveLength(1);
            expect(ctx._calls[0]?.status).toBe(403);
            expect((ctx._calls[0]?.body as { error: { code: string } }).error.code).toBe(
                'FORBIDDEN'
            );
            // The gate must STOP the chain, not merely answer: letting `next()`
            // run would hand the body to the validator anyway, which is the
            // whole failure being prevented.
            expect(next.mock.calls).toHaveLength(0);
            expect(mockIngestDraft).not.toHaveBeenCalled();
        };

        it('should return 403 when operatorPin is missing from body', async () => {
            const { ctx, next } = await runGate({ ...VALID_BODY, operatorPin: undefined });
            expectRefused(ctx, next);
        });

        it('should return 403 when operatorPin is an empty string', async () => {
            const { ctx, next } = await runGate({ ...VALID_BODY, operatorPin: '' });
            expectRefused(ctx, next);
        });

        it('should return 403 when operatorPin is wrong', async () => {
            const { ctx, next } = await runGate({ ...VALID_BODY, operatorPin: 'not-the-pin' });
            expectRefused(ctx, next);
        });

        it('should return 403 when operatorPin is a non-string value', async () => {
            const { ctx, next } = await runGate({ ...VALID_BODY, operatorPin: 12345 });
            expectRefused(ctx, next);
        });

        it('should return 403 when operatorPin is whitespace-only', async () => {
            const { ctx, next } = await runGate({ ...VALID_BODY, operatorPin: '   ' });
            expectRefused(ctx, next);
        });

        it('should return 403 when no active operator_pin credential exists in the vault (HOS-64 T-021)', async () => {
            mockGetDecryptedSocialCredential.mockResolvedValue({
                data: null,
                error: {
                    code: 'NOT_FOUND',
                    message: "No active credential found for key 'operator_pin'"
                }
            });

            const { ctx, next } = await runGate(VALID_BODY);
            expectRefused(ctx, next);
        });

        it('lets a valid PIN through to the rest of the chain', async () => {
            // The negative cases above all pass if the gate simply refuses
            // everything; this is what stops that from reading as a suite.
            const { ctx, next } = await runGate(VALID_BODY);

            expect(ctx._calls).toHaveLength(0);
            expect(next.mock.calls).toHaveLength(1);
        });

        it('refuses a body that is not JSON at all, rather than throwing', async () => {
            const ctx = buildCtxMock();
            ctx.req.json = async () => {
                throw new SyntaxError('Unexpected token');
            };
            const next = vi.fn(async () => {});

            await pinMiddleware!(ctx, next);

            expectRefused(ctx, next);
        });
    });

    // -------------------------------------------------------------------------
    // Tests — Happy path (201)
    // -------------------------------------------------------------------------

    describe('201 — successful ingestion', () => {
        it('should return 201 with post data when ingestion succeeds', async () => {
            mockIngestDraft.mockResolvedValue(SUCCESS_RESULT);
            const ctx = buildCtxMock();

            const result = await draftsHandler!(ctx, {}, VALID_BODY, {});

            // Handler returns result.data directly (no ctx.json) on SUCCESS
            expect(ctx._calls).toHaveLength(0);
            expect(result).toMatchObject({
                postId: 'post-uuid-001',
                draftId: 'draft-uuid-001',
                status: 'NEEDS_REVIEW',
                approvalStatus: 'PENDING',
                targetsCreated: 1,
                assetStatus: 'none',
                warnings: []
            });
        });

        it('should call ingestDraft with payload and actorId', async () => {
            mockIngestDraft.mockResolvedValue(SUCCESS_RESULT);
            const ctx = buildCtxMock();

            await draftsHandler!(ctx, {}, VALID_BODY, {});

            expect(mockIngestDraft).toHaveBeenCalledOnce();
            const callArg = mockIngestDraft.mock.calls[0]?.[0] as {
                payload: Record<string, unknown>;
                actorId: string;
            };
            expect(callArg?.actorId).toBe('gpt-action');
            expect(callArg?.payload).toMatchObject({
                draftId: 'draft-uuid-001',
                captionBase: 'This is a test caption for social media.'
            });
        });
    });

    // -------------------------------------------------------------------------
    // Tests — Image pipeline wiring (regression for SPEC-254 image upload)
    //
    // Regression guard: the route MUST inject a SocialImagePipelineService into
    // the ingestion service when a media provider is configured. A previous
    // version constructed `new SocialDraftIngestionService({})` with no pipeline,
    // so GPT-supplied images were never downloaded/uploaded to Cloudinary and
    // every draft reported assetStatus: 'pending' with zero social_assets rows.
    // -------------------------------------------------------------------------

    describe('image pipeline wiring (regression)', () => {
        it('builds the pipeline from the media provider and injects it into the ingestion service', async () => {
            mockIngestDraft.mockResolvedValue(SUCCESS_RESULT);
            const provider = { upload: vi.fn() };
            mockGetMediaProvider.mockReturnValue(provider);
            const ctx = buildCtxMock();

            await draftsHandler!(ctx, {}, VALID_BODY, {});

            // The pipeline was constructed with the configured media provider.
            expect(ImagePipelineMock).toHaveBeenCalledOnce();
            expect(ImagePipelineMock).toHaveBeenCalledWith({}, provider);

            // The ingestion service received the pipeline as its second argument.
            expect(IngestionServiceMock).toHaveBeenCalledOnce();
            const ingestionArgs = IngestionServiceMock.mock.calls[0];
            expect(ingestionArgs?.[1]).toBeDefined();
            expect(ingestionArgs?.[1]).toBe(ImagePipelineMock.mock.results[0]?.value);
        });

        it('skips pipeline construction when no media provider is configured', async () => {
            mockIngestDraft.mockResolvedValue(SUCCESS_RESULT);
            mockGetMediaProvider.mockReturnValue(null);
            const ctx = buildCtxMock();

            await draftsHandler!(ctx, {}, VALID_BODY, {});

            // No provider → no pipeline, and the ingestion service gets undefined.
            expect(ImagePipelineMock).not.toHaveBeenCalled();
            expect(IngestionServiceMock).toHaveBeenCalledOnce();
            expect(IngestionServiceMock.mock.calls[0]?.[1]).toBeUndefined();
        });
    });

    // -------------------------------------------------------------------------
    // Tests — Duplicate draftId (409)
    // -------------------------------------------------------------------------

    describe('409 — duplicate draft', () => {
        it('should return 409 when service returns CONFLICT', async () => {
            mockIngestDraft.mockResolvedValue(CONFLICT_RESULT);
            const ctx = buildCtxMock();

            await draftsHandler!(ctx, {}, VALID_BODY, {});

            expect(ctx._calls).toHaveLength(1);
            expect(ctx._calls[0]?.status).toBe(409);
            const body = ctx._calls[0]?.body as {
                success: false;
                error: { code: string; message: string };
            };
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('CONFLICT');
            expect(body.error.message).toContain('draft-uuid-001');
        });
    });

    // -------------------------------------------------------------------------
    // Tests — Zero valid targets (422)
    // -------------------------------------------------------------------------

    describe('422 — zero valid targets', () => {
        it('should return 422 with warnings when service returns ZERO_VALID_TARGETS', async () => {
            mockIngestDraft.mockResolvedValue(ZERO_TARGETS_RESULT);
            const ctx = buildCtxMock();

            await draftsHandler!(ctx, {}, VALID_BODY, {});

            expect(ctx._calls).toHaveLength(1);
            expect(ctx._calls[0]?.status).toBe(422);
            const body = ctx._calls[0]?.body as {
                success: false;
                error: { code: string; message: string; details: unknown[] };
            };
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('VALIDATION_ERROR');
            expect(body.error.message).toBe('All requested targets are invalid');
            expect(Array.isArray(body.error.details)).toBe(true);
            expect(body.error.details).toHaveLength(1);
        });
    });

    // -------------------------------------------------------------------------
    // Tests — Hashtag limit exceeded (400) — HOS-64 / SPEC-297a G-1
    // -------------------------------------------------------------------------

    describe('400 — hashtag limit exceeded', () => {
        it('should return 400 with per-platform violations when service returns HASHTAG_LIMIT_EXCEEDED', async () => {
            mockIngestDraft.mockResolvedValue(HASHTAG_LIMIT_EXCEEDED_RESULT);
            const ctx = buildCtxMock();

            await draftsHandler!(ctx, {}, VALID_BODY, {});

            expect(ctx._calls).toHaveLength(1);
            expect(ctx._calls[0]?.status).toBe(400);
            const body = ctx._calls[0]?.body as {
                success: false;
                error: { code: string; message: string; details: unknown[] };
            };
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('HASHTAG_LIMIT_EXCEEDED');
            expect(body.error.message).toBe(
                'Draft exceeds the configured hashtag limit for one or more target platforms'
            );
            expect(body.error.details).toEqual([{ platform: 'X', count: 6, max: 5, excessBy: 1 }]);
        });
    });

    // -------------------------------------------------------------------------
    // Tests — Internal error (500)
    // -------------------------------------------------------------------------

    describe('500 — internal error', () => {
        it('should return 500 when service returns INTERNAL_ERROR', async () => {
            mockIngestDraft.mockResolvedValue(INTERNAL_ERROR_RESULT);
            const ctx = buildCtxMock();

            await draftsHandler!(ctx, {}, VALID_BODY, {});

            expect(ctx._calls).toHaveLength(1);
            expect(ctx._calls[0]?.status).toBe(500);
            const body = ctx._calls[0]?.body as { success: false; error: { code: string } };
            expect(body.success).toBe(false);
            expect(body.error.code).toBe('INTERNAL_ERROR');
        });
    });

    // -------------------------------------------------------------------------
    // Tests — PIN validation edge cases (whitespace-only, type coercion)
    // -------------------------------------------------------------------------

    describe('PIN env guard — edge cases', () => {
        it('should return 403 when operatorPin is whitespace-only', async () => {
            // `validateOperatorPin` trims the pin and rejects empty after trim.
            // Driven through the MIDDLEWARE, which is where the check lives
            // since HOS-425 — the handler no longer looks at the PIN at all.
            const ctx = buildCtxMock();
            ctx.req.json = async () => ({ ...VALID_BODY, operatorPin: '   ' });
            const next = vi.fn(async () => {});

            await pinMiddleware!(ctx, next);

            expect(ctx._calls[0]?.status).toBe(403);
            expect((ctx._calls[0]?.body as { error: { code: string } }).error.code).toBe(
                'FORBIDDEN'
            );
            expect(next.mock.calls).toHaveLength(0);
            expect(mockIngestDraft).not.toHaveBeenCalled();
        });

        it('should not call service when PIN is valid but service is not configured', async () => {
            // Sanity check: correct PIN bypasses the PIN guard and reaches the service.
            mockIngestDraft.mockResolvedValue(SUCCESS_RESULT);
            const ctx = buildCtxMock();

            await draftsHandler!(ctx, {}, VALID_BODY, {});

            // PIN guard did NOT block — service was called.
            expect(mockIngestDraft).toHaveBeenCalledOnce();
        });
    });
});
