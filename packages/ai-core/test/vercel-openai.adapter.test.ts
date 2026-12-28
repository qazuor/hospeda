/**
 * Unit tests for `OpenAiAdapter` (SPEC-173 T-013).
 *
 * All Vercel AI SDK calls are mocked — no network calls, no real API keys.
 *
 * Guarantees:
 * - Constructor passes `apiKey` to `createOpenAI`.
 * - `generateText` calls the SDK's `generateText` with the right model, prompt
 *   or messages, and maps the result to `GenerateTextResponse`.
 * - `streamText` calls the SDK's `streamText`, yields delta chunks from
 *   `textStream`, and resolves `meta` from `usage`/`finishReason`.
 * - `generateObject` calls the SDK's `generateObject` with `zodSchema(schema)`,
 *   maps the result to `{ object, ...meta }`.
 * - `extractIntent` calls `generateObject` internally and returns an `AiIntent`.
 * - `moderate` calls the OpenAI Moderation REST endpoint and maps the response.
 * - `embed` throws `NotImplementedError`.
 * - `id` is always `'openai'`.
 *
 * AAA pattern: Arrange / Act / Assert.
 *
 * Mocking strategy: use `vi.hoisted()` to declare mock functions before the
 * `vi.mock()` factory is hoisted, which avoids the temporal dead-zone error
 * that occurs when factory closures reference `const` variables declared below.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Declare mock functions with vi.hoisted() so they are available when the
// vi.mock() factories are hoisted to the top of the file at runtime.
// ---------------------------------------------------------------------------

const {
    mockGenerateText,
    mockStreamText,
    mockGenerateObject,
    mockZodSchema,
    mockCreateOpenAI,
    mockOpenAiProvider
} = vi.hoisted(() => {
    // mockOpenAiProvider is the callable returned by createOpenAI.
    // It needs a .chat() sub-method for the local-compatible-provider path.
    const mockChatModel = { type: 'fake-chat-lm' } as const;
    const mockOpenAiProvider = vi.fn() as ReturnType<typeof import('@ai-sdk/openai').createOpenAI>;
    // Attach a .chat() method mirroring the real @ai-sdk/openai API.
    (mockOpenAiProvider as unknown as { chat: (id: string) => typeof mockChatModel }).chat = vi
        .fn()
        .mockReturnValue(mockChatModel);
    return {
        mockGenerateText: vi.fn(),
        mockStreamText: vi.fn(),
        mockGenerateObject: vi.fn(),
        mockZodSchema: vi.fn((s: unknown) => s),
        mockCreateOpenAI: vi.fn(() => mockOpenAiProvider),
        mockOpenAiProvider
    };
});

vi.mock('ai', () => ({
    generateText: mockGenerateText,
    streamText: mockStreamText,
    generateObject: mockGenerateObject,
    zodSchema: mockZodSchema
}));

vi.mock('@ai-sdk/openai', () => ({
    createOpenAI: mockCreateOpenAI
}));

// ---------------------------------------------------------------------------
// Import adapter AFTER mocks are set up.
// ---------------------------------------------------------------------------

import { NotImplementedError, OpenAiAdapter } from '../src/providers/index.js';
import { FEATURES_WITHOUT_STRICT_JSON_SCHEMA } from '../src/providers/vercel-openai.adapter.js';

// ---------------------------------------------------------------------------
// Shared test fixtures
// ---------------------------------------------------------------------------

const TEST_API_KEY = 'test-openai-key';
const MOCK_MODEL_ID = 'mock-openai-model';

/** Minimal fake SDK LanguageModel instance (just needs to be truthy). */
const FAKE_LANGUAGE_MODEL = { type: 'fake-lm' } as const;

/**
 * Fake usage as returned by SDK v6.
 * SDK v6 uses `inputTokens`/`outputTokens` (not `promptTokens`/`completionTokens`).
 */
const FAKE_SDK_USAGE = {
    inputTokens: 10,
    outputTokens: 20,
    inputTokenDetails: {
        noCacheTokens: undefined,
        cacheReadTokens: undefined,
        cacheWriteTokens: undefined
    },
    outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined }
};

/** Expected mapped usage (platform shape: promptTokens / completionTokens / totalTokens). */
const EXPECTED_USAGE = { promptTokens: 10, completionTokens: 20, totalTokens: 30 };

// ---------------------------------------------------------------------------
// beforeEach: reset mocks and configure default return values
// ---------------------------------------------------------------------------

beforeEach(() => {
    vi.resetAllMocks();

    // Re-wire mockCreateOpenAI after reset so it still returns the provider factory.
    mockOpenAiProvider.mockReturnValue(FAKE_LANGUAGE_MODEL);
    // Re-wire the .chat() sub-method after reset.
    (mockOpenAiProvider as unknown as { chat: ReturnType<typeof vi.fn> }).chat = vi
        .fn()
        .mockReturnValue({ type: 'fake-chat-lm' });
    mockCreateOpenAI.mockReturnValue(mockOpenAiProvider);
    // mockZodSchema is a pass-through by default after reset; re-assign.
    mockZodSchema.mockImplementation(function (s: unknown) {
        return s;
    });
});

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

describe('OpenAiAdapter', () => {
    describe('id', () => {
        it('should always be "openai"', () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });

            // Assert
            expect(adapter.id).toBe('openai');
        });
    });

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------

    describe('constructor', () => {
        it('should pass the apiKey to createOpenAI', () => {
            // Act
            new OpenAiAdapter({ apiKey: TEST_API_KEY });

            // Assert
            expect(mockCreateOpenAI).toHaveBeenCalledWith({ apiKey: TEST_API_KEY });
        });

        it('should call createOpenAI exactly once', () => {
            // Act
            new OpenAiAdapter({ apiKey: TEST_API_KEY });

            // Assert
            expect(mockCreateOpenAI).toHaveBeenCalledTimes(1);
        });

        it('should pass baseURL to createOpenAI when provided', () => {
            // Act
            new OpenAiAdapter({ apiKey: TEST_API_KEY, baseURL: 'http://localhost:11434/v1' });

            // Assert
            expect(mockCreateOpenAI).toHaveBeenCalledWith({
                apiKey: TEST_API_KEY,
                baseURL: 'http://localhost:11434/v1',
                // Follows no redirect: see operator-address-redirects.test.ts.
                fetch: expect.any(Function)
            });
        });

        it('should omit baseURL from createOpenAI when not provided', () => {
            // Act
            new OpenAiAdapter({ apiKey: TEST_API_KEY });

            // Assert: called with only apiKey — no baseURL key
            expect(mockCreateOpenAI).toHaveBeenCalledWith({ apiKey: TEST_API_KEY });
        });
    });

    // -------------------------------------------------------------------------
    // resolveLanguageModel — endpoint routing (chat vs Responses API)
    // -------------------------------------------------------------------------

    describe('endpoint routing (chat vs Responses API)', () => {
        it('should use provider.chat(model) when baseURL is configured (local/compatible provider)', async () => {
            // Arrange: adapter built with a custom baseURL → local Ollama-style server
            const adapter = new OpenAiAdapter({
                apiKey: TEST_API_KEY,
                baseURL: 'http://localhost:11434/v1'
            });
            mockGenerateText.mockResolvedValueOnce({
                text: 'ok',
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.generateText({
                feature: 'text_improve',
                locale: 'es',
                model: MOCK_MODEL_ID,
                prompt: 'hello'
            });

            // Assert: .chat() was called (chat-completions endpoint), not the bare callable
            const chatFn = (mockOpenAiProvider as unknown as { chat: ReturnType<typeof vi.fn> })
                .chat;
            expect(chatFn).toHaveBeenCalledWith(MOCK_MODEL_ID);
            // The bare provider callable should NOT have been called for model resolution
            expect(mockOpenAiProvider).not.toHaveBeenCalledWith(MOCK_MODEL_ID);
        });

        it('should use provider(model) — Responses API — when no baseURL is set (real OpenAI)', async () => {
            // Arrange: adapter without baseURL → real OpenAI Responses API
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            mockGenerateText.mockResolvedValueOnce({
                text: 'ok',
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.generateText({
                feature: 'text_improve',
                locale: 'es',
                model: MOCK_MODEL_ID,
                prompt: 'hello'
            });

            // Assert: bare provider callable used (Responses API), not .chat()
            expect(mockOpenAiProvider).toHaveBeenCalledWith(MOCK_MODEL_ID);
            const chatFn = (mockOpenAiProvider as unknown as { chat: ReturnType<typeof vi.fn> })
                .chat;
            expect(chatFn).not.toHaveBeenCalled();
        });
    });

    // -------------------------------------------------------------------------
    // maxRetries: 0 — engine is the sole retry authority
    // -------------------------------------------------------------------------

    describe('maxRetries: 0 (engine retry authority)', () => {
        it('generateText passes maxRetries:0 to the SDK to prevent retry stacking', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            mockGenerateText.mockResolvedValueOnce({
                text: 'ok',
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.generateText({ feature: 'text_improve', locale: 'es', prompt: 'hi' });

            // Assert: SDK call includes maxRetries:0 so the engine's withRetry is
            // the sole retry authority (prevents up to 6-call stacking).
            expect(mockGenerateText).toHaveBeenCalledWith(
                expect.objectContaining({ maxRetries: 0 })
            );
        });

        it('streamText passes maxRetries:0 to the SDK', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            async function* fakeTextStream() {
                yield 'chunk';
            }
            mockStreamText.mockReturnValueOnce({
                textStream: fakeTextStream(),
                usage: Promise.resolve(FAKE_SDK_USAGE),
                finishReason: Promise.resolve('stop')
            });

            // Act
            const { stream } = await adapter.streamText({
                feature: 'chat',
                locale: 'es',
                prompt: 'hi'
            });
            // drain the stream so meta resolves cleanly
            for await (const _ of stream) {
                // drain
            }

            // Assert
            expect(mockStreamText).toHaveBeenCalledWith(expect.objectContaining({ maxRetries: 0 }));
        });

        it('generateObject passes maxRetries:0 to the SDK', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            const schema = z.object({ value: z.string() });
            mockGenerateObject.mockResolvedValueOnce({
                object: { value: 'test' },
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.generateObject({ feature: 'search', locale: 'es', prompt: 'q' }, schema);

            // Assert
            expect(mockGenerateObject).toHaveBeenCalledWith(
                expect.objectContaining({ maxRetries: 0 })
            );
        });
    });

    // -------------------------------------------------------------------------
    // generateText
    // -------------------------------------------------------------------------

    describe('generateText', () => {
        it('should call SDK generateText with the resolved model and prompt', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            mockGenerateText.mockResolvedValueOnce({
                text: 'Generated text',
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop',
                response: { modelId: MOCK_MODEL_ID }
            });

            // Act
            await adapter.generateText({
                feature: 'text_improve',
                locale: 'es',
                model: MOCK_MODEL_ID,
                prompt: 'hello'
            });

            // Assert
            expect(mockOpenAiProvider).toHaveBeenCalledWith(MOCK_MODEL_ID);
            expect(mockGenerateText).toHaveBeenCalledWith(
                expect.objectContaining({
                    model: FAKE_LANGUAGE_MODEL,
                    prompt: 'hello'
                })
            );
        });

        it('should use the default model when no model override is provided', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            mockGenerateText.mockResolvedValueOnce({
                text: 'text',
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.generateText({
                feature: 'text_improve',
                locale: 'es',
                prompt: 'hello'
            });

            // Assert — default model is 'gpt-4o-mini'
            expect(mockOpenAiProvider).toHaveBeenCalledWith('gpt-4o-mini');
        });

        it('should pass messages array to the SDK when provided', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            mockGenerateText.mockResolvedValueOnce({
                text: 'reply',
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });
            const messages = [{ role: 'user' as const, content: 'hi' }];

            // Act
            await adapter.generateText({
                feature: 'chat',
                locale: 'en',
                messages
            });

            // Assert
            expect(mockGenerateText).toHaveBeenCalledWith(expect.objectContaining({ messages }));
        });

        it('should map SDK usage to AiUsageStats (inputTokens → promptTokens)', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            mockGenerateText.mockResolvedValueOnce({
                text: 'result',
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            const result = await adapter.generateText({
                feature: 'search',
                locale: 'es',
                prompt: 'test'
            });

            // Assert
            expect(result.usage).toEqual(EXPECTED_USAGE);
        });

        it('should return provider "openai", the resolved model, and finishReason', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            mockGenerateText.mockResolvedValueOnce({
                text: 'ok',
                usage: FAKE_SDK_USAGE,
                finishReason: 'length'
            });

            // Act
            const result = await adapter.generateText({
                feature: 'support',
                locale: 'en',
                model: MOCK_MODEL_ID,
                prompt: 'p'
            });

            // Assert
            expect(result.provider).toBe('openai');
            expect(result.model).toBe(MOCK_MODEL_ID);
            expect(result.finishReason).toBe('length');
        });

        it('should pass temperature and maxTokens params to the SDK', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            mockGenerateText.mockResolvedValueOnce({
                text: 'ok',
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.generateText({
                feature: 'text_improve',
                locale: 'es',
                prompt: 'p',
                params: { temperature: 0.7, maxTokens: 200 }
            });

            // Assert
            expect(mockGenerateText).toHaveBeenCalledWith(
                expect.objectContaining({ temperature: 0.7, maxOutputTokens: 200 })
            );
        });

        it('should forward `system` to the SDK native system option (not a role:"system" message)', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            mockGenerateText.mockResolvedValueOnce({
                text: 'ok',
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.generateText({
                feature: 'search',
                locale: 'es',
                system: 'You are a friendly assistant.',
                messages: [{ role: 'user', content: 'hola' }]
            });

            // Assert
            expect(mockGenerateText).toHaveBeenCalledWith(
                expect.objectContaining({ system: 'You are a friendly assistant.' })
            );
            const callArgs = mockGenerateText.mock.calls[0]?.[0] as { messages: unknown[] };
            expect(callArgs.messages.some((m) => (m as { role: string }).role === 'system')).toBe(
                false
            );
        });
    });

    // -------------------------------------------------------------------------
    // streamText
    // -------------------------------------------------------------------------

    describe('streamText', () => {
        it('should call SDK streamText with the resolved model', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            async function* fakeTextStream() {
                yield 'hello';
                yield ' world';
            }
            mockStreamText.mockReturnValueOnce({
                textStream: fakeTextStream(),
                usage: Promise.resolve(FAKE_SDK_USAGE),
                finishReason: Promise.resolve('stop')
            });

            // Act
            await adapter.streamText({
                feature: 'chat',
                locale: 'es',
                model: MOCK_MODEL_ID,
                prompt: 'hi'
            });

            // Assert
            expect(mockOpenAiProvider).toHaveBeenCalledWith(MOCK_MODEL_ID);
            expect(mockStreamText).toHaveBeenCalledWith(
                expect.objectContaining({ model: FAKE_LANGUAGE_MODEL })
            );
        });

        it('should yield StreamTextChunk objects wrapping each delta from textStream', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            async function* fakeTextStream() {
                yield 'foo';
                yield 'bar';
            }
            mockStreamText.mockReturnValueOnce({
                textStream: fakeTextStream(),
                usage: Promise.resolve(FAKE_SDK_USAGE),
                finishReason: Promise.resolve('stop')
            });

            // Act
            const { stream } = await adapter.streamText({
                feature: 'chat',
                locale: 'en',
                prompt: 'q'
            });
            const chunks: string[] = [];
            for await (const chunk of stream) {
                chunks.push(chunk.delta);
            }

            // Assert
            expect(chunks).toEqual(['foo', 'bar']);
        });

        it('should resolve meta with mapped usage and finishReason after stream is drained', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            async function* fakeTextStream() {
                yield 'chunk';
            }
            mockStreamText.mockReturnValueOnce({
                textStream: fakeTextStream(),
                usage: Promise.resolve(FAKE_SDK_USAGE),
                finishReason: Promise.resolve('stop')
            });

            // Act
            const { stream, meta } = await adapter.streamText({
                feature: 'support',
                locale: 'es',
                prompt: 'help'
            });
            for await (const _ of stream) {
                // drain
            }
            const finalMeta = await meta;

            // Assert
            expect(finalMeta.provider).toBe('openai');
            expect(finalMeta.usage).toEqual(EXPECTED_USAGE);
            expect(finalMeta.finishReason).toBe('stop');
        });

        it('should include the resolved model in meta', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            async function* fakeTextStream() {
                yield '';
            }
            mockStreamText.mockReturnValueOnce({
                textStream: fakeTextStream(),
                usage: Promise.resolve(FAKE_SDK_USAGE),
                finishReason: Promise.resolve('stop')
            });

            // Act
            const { stream, meta } = await adapter.streamText({
                feature: 'text_improve',
                locale: 'es',
                model: MOCK_MODEL_ID,
                prompt: 'p'
            });
            for await (const _ of stream) {
                // drain
            }
            const finalMeta = await meta;

            // Assert
            expect(finalMeta.model).toBe(MOCK_MODEL_ID);
        });

        it('should forward `system` to the SDK native system option (not a role:"system" message)', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            async function* fakeTextStream() {
                yield 'ok';
            }
            mockStreamText.mockReturnValueOnce({
                textStream: fakeTextStream(),
                usage: Promise.resolve(FAKE_SDK_USAGE),
                finishReason: Promise.resolve('stop')
            });

            // Act
            await adapter.streamText({
                feature: 'search',
                locale: 'es',
                system: 'You are a friendly assistant.',
                messages: [{ role: 'user', content: 'hola' }]
            });

            // Assert
            expect(mockStreamText).toHaveBeenCalledWith(
                expect.objectContaining({ system: 'You are a friendly assistant.' })
            );
            const callArgs = mockStreamText.mock.calls[0]?.[0] as { messages: unknown[] };
            expect(callArgs.messages.some((m) => (m as { role: string }).role === 'system')).toBe(
                false
            );
        });
    });

    // -------------------------------------------------------------------------
    // generateObject
    // -------------------------------------------------------------------------

    describe('generateObject', () => {
        it('should call SDK generateObject with zodSchema-wrapped schema and prompt', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            const schema = z.object({ name: z.string() });
            mockGenerateObject.mockResolvedValueOnce({
                object: { name: 'result' },
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.generateObject(
                { feature: 'search', locale: 'es', prompt: 'find' },
                schema
            );

            // Assert
            expect(mockGenerateObject).toHaveBeenCalledWith(
                expect.objectContaining({
                    prompt: 'find',
                    model: FAKE_LANGUAGE_MODEL
                })
            );
            expect(mockZodSchema).toHaveBeenCalledWith(schema);
        });

        it('should return the typed object from the SDK result', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            const schema = z.object({ value: z.number() });
            mockGenerateObject.mockResolvedValueOnce({
                object: { value: 42 },
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            const result = await adapter.generateObject(
                { feature: 'search', locale: 'en', prompt: 'give me 42' },
                schema
            );

            // Assert
            expect(result.object).toEqual({ value: 42 });
        });

        it('should include usage, provider, model, and finishReason in the result', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            const schema = z.object({ x: z.boolean() });
            mockGenerateObject.mockResolvedValueOnce({
                object: { x: true },
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            const result = await adapter.generateObject(
                { feature: 'chat', locale: 'es', prompt: 'q', model: MOCK_MODEL_ID },
                schema
            );

            // Assert
            expect(result.usage).toEqual(EXPECTED_USAGE);
            expect(result.provider).toBe('openai');
            expect(result.model).toBe(MOCK_MODEL_ID);
            expect(result.finishReason).toBe('stop');
        });
    });

    // -------------------------------------------------------------------------
    // generateObject — OpenAI strict JSON-schema opt-out (regression)
    // -------------------------------------------------------------------------

    describe('generateObject strict JSON-schema opt-out', () => {
        // Regression (AI search broken in prod): OpenAI structured-outputs strict
        // mode (the AI SDK default) rejects an output schema that has optional
        // properties with "Invalid schema for response_format ... 'required' is
        // required ... Missing '<field>'". Such features opt out via
        // providerOptions.openai.strictJsonSchema:false (FEATURES_WITHOUT_STRICT_JSON_SCHEMA).
        // The set is empty since HOS-2294: `accommodation_import` and `search` both
        // send a required + nullable schema and run strict.

        it('HOS-2294: extractIntent opts out of strict per call while search stays strict', async () => {
            // Arrange: AiIntentSchema (open entities record) is not expressible in strict mode.
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            mockGenerateObject.mockResolvedValue({
                object: { kind: 'search', confidence: 0.9, entities: {}, rawQuery: 'q' },
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.extractIntent({ query: 'q', locale: 'es' });

            // Assert
            const call = mockGenerateObject.mock.calls.at(-1)?.[0] as { providerOptions?: unknown };
            expect(call?.providerOptions).toEqual({ openai: { strictJsonSchema: false } });
            expect(FEATURES_WITHOUT_STRICT_JSON_SCHEMA.has('search')).toBe(false);
        });

        it('HOS-2294: search runs strict (required + nullable schema, no opt-out)', async () => {
            // Arrange: the lenient mode let the model rename filter keys, silently dropped.
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            const schema = z.object({ minGuests: z.number().nullable() });
            mockGenerateObject.mockResolvedValue({
                object: { minGuests: null },
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.generateObject({ feature: 'search', locale: 'es', prompt: 'q' }, schema);

            // Assert
            expect(FEATURES_WITHOUT_STRICT_JSON_SCHEMA.has('search')).toBe(false);
            const call = mockGenerateObject.mock.calls.at(-1)?.[0] as { providerOptions?: unknown };
            expect(call?.providerOptions).toBeUndefined();
        });

        it('HOS-2250: accommodation_import runs strict (required + nullable schema, no opt-out)', async () => {
            // Arrange: the measured failure (renamed keys silently dropped) needs strict mode.
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            const schema = z.object({ capacity: z.number().nullable() });
            mockGenerateObject.mockResolvedValue({
                object: { capacity: null },
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act: with and without a configured reasoning effort (production runs `low`).
            await adapter.generateObject(
                { feature: 'accommodation_import', locale: 'es', prompt: 'q' },
                schema
            );
            await adapter.generateObject(
                {
                    feature: 'accommodation_import',
                    locale: 'es',
                    prompt: 'q',
                    params: { reasoningEffort: 'low' }
                },
                schema
            );

            // Assert
            expect(FEATURES_WITHOUT_STRICT_JSON_SCHEMA.has('accommodation_import')).toBe(false);
            const first = mockGenerateObject.mock.calls[0]?.[0] as { providerOptions?: unknown };
            const second = mockGenerateObject.mock.calls[1]?.[0] as { providerOptions?: unknown };
            expect(first?.providerOptions).toBeUndefined();
            expect(second?.providerOptions).toEqual({ openai: { reasoningEffort: 'low' } });
        });

        it('keeps strict JSON schema (no opt-out) for features not in the list, e.g. "chat"', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            const schema = z.object({ value: z.string() });
            mockGenerateObject.mockResolvedValueOnce({
                object: { value: 'x' },
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.generateObject({ feature: 'chat', locale: 'es', prompt: 'q' }, schema);

            // Assert: no strict opt-out passed for non-listed features
            const callArgs = mockGenerateObject.mock.calls[0]?.[0] as {
                providerOptions?: unknown;
            };
            expect(callArgs?.providerOptions).toBeUndefined();
        });
    });

    // -------------------------------------------------------------------------
    // extractIntent
    // -------------------------------------------------------------------------

    describe('extractIntent', () => {
        it('should return an AiIntent with the rawQuery from the input', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            const fakeIntent = {
                kind: 'search',
                confidence: 0.9,
                entities: { location: 'Colón' },
                rawQuery: 'cabaña en Colón'
            };
            mockGenerateObject.mockResolvedValueOnce({
                object: fakeIntent,
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            const intent = await adapter.extractIntent({
                query: 'cabaña en Colón',
                locale: 'es'
            });

            // Assert
            expect(intent.rawQuery).toBe('cabaña en Colón');
            expect(intent.kind).toBe('search');
            expect(intent.confidence).toBe(0.9);
        });

        it('should call generateObject with a Zod schema (zodSchema called once)', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            mockGenerateObject.mockResolvedValueOnce({
                object: { kind: 'stub', confidence: 0.5, entities: {}, rawQuery: 'q' },
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.extractIntent({ query: 'q' });

            // Assert — zodSchema is called (wrapping AiIntentSchema)
            expect(mockZodSchema).toHaveBeenCalledTimes(1);
            expect(mockGenerateObject).toHaveBeenCalledTimes(1);
        });

        it('should include the locale hint in the prompt when locale is provided', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            mockGenerateObject.mockResolvedValueOnce({
                object: { kind: 'stub', confidence: 0.5, entities: {}, rawQuery: 'hi' },
                usage: FAKE_SDK_USAGE,
                finishReason: 'stop'
            });

            // Act
            await adapter.extractIntent({ query: 'hi', locale: 'pt' });

            // Assert — prompt passed to generateObject contains locale hint
            const callArgs = mockGenerateObject.mock.calls[0]?.[0] as { prompt?: string };
            expect(callArgs?.prompt).toContain('pt');
        });
    });

    // -------------------------------------------------------------------------
    // moderate
    // -------------------------------------------------------------------------

    describe('moderate', () => {
        it('should call the OpenAI Moderation REST endpoint with the input text', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            const mockFetch = vi.fn().mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    results: [
                        {
                            flagged: false,
                            categories: { hate: false, violence: false },
                            category_scores: { hate: 0.001, violence: 0.002 }
                        }
                    ]
                })
            });
            vi.stubGlobal('fetch', mockFetch);

            // Act
            await adapter.moderate({ input: 'benign content' });

            // Assert
            expect(mockFetch).toHaveBeenCalledWith(
                'https://api.openai.com/v1/moderations',
                expect.objectContaining({
                    method: 'POST',
                    headers: expect.objectContaining({
                        Authorization: `Bearer ${TEST_API_KEY}`
                    }),
                    body: JSON.stringify({ input: 'benign content' })
                })
            );

            vi.unstubAllGlobals();
        });

        it('should return flagged: false and categories for clean content', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValueOnce({
                    ok: true,
                    json: async () => ({
                        results: [
                            {
                                flagged: false,
                                categories: { hate: false },
                                category_scores: { hate: 0.001 }
                            }
                        ]
                    })
                })
            );

            // Act
            const result = await adapter.moderate({ input: 'hello world' });

            // Assert
            expect(result.flagged).toBe(false);
            expect(result.categories).toEqual({ hate: false });
            expect(result.scores).toEqual({ hate: 0.001 });

            vi.unstubAllGlobals();
        });

        it('should return flagged: true when content violates policy', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValueOnce({
                    ok: true,
                    json: async () => ({
                        results: [
                            {
                                flagged: true,
                                categories: { hate: true, violence: false },
                                category_scores: { hate: 0.95, violence: 0.1 }
                            }
                        ]
                    })
                })
            );

            // Act
            const result = await adapter.moderate({ input: 'hateful content' });

            // Assert
            expect(result.flagged).toBe(true);
            expect(result.categories.hate).toBe(true);

            vi.unstubAllGlobals();
        });

        it('should throw when the API returns a non-OK status', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValueOnce({
                    ok: false,
                    status: 401,
                    statusText: 'Unauthorized'
                })
            );

            // Act + Assert
            await expect(adapter.moderate({ input: 'test' })).rejects.toThrow('401');

            vi.unstubAllGlobals();
        });

        it('should return a safe fallback when the results array is empty', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValueOnce({
                    ok: true,
                    json: async () => ({ results: [] })
                })
            );

            // Act
            const result = await adapter.moderate({ input: 'edge case' });

            // Assert
            expect(result.flagged).toBe(false);
            expect(result.categories).toEqual({});

            vi.unstubAllGlobals();
        });
    });

    // -------------------------------------------------------------------------
    // embed (V2 stub)
    // -------------------------------------------------------------------------

    describe('embed', () => {
        it('should throw NotImplementedError', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });

            // Act + Assert
            await expect(adapter.embed({ text: 'some text' })).rejects.toThrow(NotImplementedError);
        });

        it('should include "embed" in the error message', async () => {
            // Arrange
            const adapter = new OpenAiAdapter({ apiKey: TEST_API_KEY });

            // Act + Assert
            await expect(adapter.embed({ text: 'test' })).rejects.toThrow('embed');
        });
    });
});
