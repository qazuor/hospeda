/**
 * Tests for ai-service.factory (SPEC-173 T-043).
 *
 * ## Coverage
 *
 * 1. `createConfiguredAiService` decrypts openai + anthropic credentials and
 *    passes them to `createAiService`.
 * 2. `buildGetProvider` returns `OpenAiAdapter` when a key is present for 'openai'.
 * 3. `buildGetProvider` returns `AnthropicAdapter` when a key is present for 'anthropic'.
 * 4. `buildGetProvider` returns `StubProvider` for 'stub' regardless of keyMap.
 * 5. `buildGetProvider` throws `AiProviderUnconfiguredError` for a provider with
 *    no key in the map (SPEC-198 — moderation fail-CLOSED).
 * 6. `buildGetProvider` throws `AiProviderUnconfiguredError` for an unknown provider ID.
 * 7. The `checkCeiling` passed to `createAiService` composes `checkCostCeiling`
 *    with the alert hook (calling it invokes `checkCostCeiling` with `onThresholdAlert` set).
 * 8. `getNow` returns a `Date` instance.
 * 9. `recordEvent` does not throw and calls `apiLogger.debug`.
 * 10. Plaintext key is never passed to `apiLogger` in any call.
 * 11. A missing credential for a provider is silently skipped (no throw).
 *
 * @module test/services/ai-service.factory
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Typed captured-input shape (used by the mock to record what createAiService
// received — gives tests typed dot-notation access to the injected fields).
// ---------------------------------------------------------------------------

interface CapturedAiServiceInput {
    getProvider: ((id: string) => unknown) | undefined;
    checkCeiling: ((input: { feature: string; now: Date }) => Promise<void>) | undefined;
    getNow: (() => Date) | undefined;
    recordEvent:
        | ((event: { type: string; feature?: string; providerId?: string }) => void)
        | undefined;
    defaultLocale: string | undefined;
}

// ---------------------------------------------------------------------------
// Hoisted mock state (vi.hoisted must run before vi.mock factories)
// ---------------------------------------------------------------------------

const {
    mockCreateAiService,
    mockGetDecryptedAiProviderCredential,
    mockCheckCostCeiling,
    mockCreateAiCostThresholdAlertHook,
    mockOpenAiAdapterConstructor,
    mockAnthropicAdapterConstructor,
    mockStubProviderConstructor,
    MockAiProviderUnconfiguredError,
    mockApiLogger,
    mockFindUnconfiguredFeatures,
    capturedCreateAiServiceInput
} = vi.hoisted(() => {
    // HOS-1220: the factory alerts when ai_settings does not configure every
    // AI feature. Default to "everything configured" so existing tests are
    // unaffected; the alert test overrides it.
    const mockFindUnconfiguredFeatures = vi.fn().mockReturnValue([]);
    // Capture the input passed to createAiService so tests can inspect each field
    // with typed dot-notation access.
    const capturedCreateAiServiceInput: { current: CapturedAiServiceInput | null } = {
        current: null
    };

    const mockCreateAiService = vi.fn().mockImplementation((input: CapturedAiServiceInput) => {
        capturedCreateAiServiceInput.current = input;
        // Return a minimal AiService-shaped object.
        return {
            engine: {},
            generateText: vi.fn(),
            generateObject: vi.fn(),
            extractIntent: vi.fn(),
            moderate: vi.fn(),
            embed: vi.fn()
        };
    });

    const mockGetDecryptedAiProviderCredential = vi.fn().mockResolvedValue({
        data: { providerId: 'openai', plaintextKey: 'sk-test-openai-key' }
    });

    const mockCheckCostCeiling = vi.fn().mockResolvedValue(undefined);

    const mockAlertHookFn = vi.fn();
    const mockCreateAiCostThresholdAlertHook = vi.fn().mockReturnValue(mockAlertHookFn);

    const mockOpenAiAdapterConstructor = vi.fn().mockImplementation(function (this: object) {
        Object.assign(this, { _type: 'OpenAiAdapter' });
    });
    const mockAnthropicAdapterConstructor = vi.fn().mockImplementation(function (this: object) {
        Object.assign(this, { _type: 'AnthropicAdapter' });
    });
    const mockStubProviderConstructor = vi.fn().mockImplementation(function (this: object) {
        Object.assign(this, { _type: 'StubProvider' });
    });

    // SPEC-198: a real error class so the factory's `throw new
    // AiProviderUnconfiguredError(...)` works through the mocked @repo/ai-core
    // and `instanceof` assertions hold. Mirrors the production class shape
    // (engineCode + providerId + PROVIDER_UNCONFIGURED message).
    class MockAiProviderUnconfiguredError extends Error {
        readonly engineCode = 'PROVIDER_UNCONFIGURED';
        readonly providerId: string;
        constructor(input: { providerId: string; detail?: string }) {
            super(
                input.detail ??
                    `AI provider '${input.providerId}' is not configured (no resolvable credential). Store a key via the admin credentials API.`
            );
            this.name = 'AiProviderUnconfiguredError';
            this.providerId = input.providerId;
        }
    }

    const mockApiLogger = {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn()
    };

    return {
        mockCreateAiService,
        mockGetDecryptedAiProviderCredential,
        mockCheckCostCeiling,
        mockCreateAiCostThresholdAlertHook,
        mockOpenAiAdapterConstructor,
        mockAnthropicAdapterConstructor,
        mockStubProviderConstructor,
        MockAiProviderUnconfiguredError,
        mockApiLogger,
        mockFindUnconfiguredFeatures,
        capturedCreateAiServiceInput
    };
});

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('@repo/ai-core', () => {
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
        createAiService: mockCreateAiService,
        checkCostCeiling: mockCheckCostCeiling,
        OpenAiAdapter: mockOpenAiAdapterConstructor,
        AnthropicAdapter: mockAnthropicAdapterConstructor,
        StubProvider: mockStubProviderConstructor,
        AiProviderUnconfiguredError: MockAiProviderUnconfiguredError,
        AiFeatureNotConfiguredError,
        // resolveConfig: returns minimal config with no moderation field by default
        // (opt-in disabled). Tests that need a moderation provider must override this.
        resolveConfig: vi.fn().mockResolvedValue({ providers: {}, features: {} }),
        // HOS-1220: detection helper the factory calls to alert on an
        // incomplete feature configuration.
        findUnconfiguredFeatures: mockFindUnconfiguredFeatures
    };
});

vi.mock('../../src/services/ai-credential-vault.service', () => ({
    getDecryptedAiProviderCredential: mockGetDecryptedAiProviderCredential
}));

vi.mock('../../src/services/ai-cost-alert.service', () => ({
    createAiCostThresholdAlertHook: mockCreateAiCostThresholdAlertHook
}));

// Mock the new observability sink so the factory test remains isolated from
// Sentry / Umami and the existing recordEvent assertions still pass.
vi.mock('../../src/services/ai-observability.service', () => ({
    createAiObservabilityRecordEvent: vi.fn(() => {
        // Return a thin wrapper that calls apiLogger.debug exactly as the old
        // inline lambda did — preserving the existing factory test assertions.
        return (event: { type: string; feature?: string }) => {
            mockApiLogger.debug(
                {
                    aiEngineEvent: event.type,
                    feature: event.feature
                },
                'ai-engine event'
            );
        };
    })
}));

vi.mock('@repo/db', () => ({
    getDb: vi.fn(() => ({
        select: vi.fn().mockReturnValue({
            from: vi.fn().mockReturnValue({
                where: vi.fn().mockResolvedValue([
                    { providerId: 'openai', metadata: null },
                    { providerId: 'anthropic', metadata: null }
                ])
            })
        })
    })),
    aiProviderCredentials: {
        providerId: 'provider_id',
        metadata: 'metadata'
    }
}));

vi.mock('drizzle-orm', () => ({
    isNull: vi.fn(() => true)
}));

// The address checks have their own suite; here only which addresses reach them.
vi.mock('@repo/utils/safe-fetch', () => ({
    checkExternalUrl: async ({ url }: { url: string }) =>
        url.startsWith('https://') && !url.includes('internal')
            ? { ok: true }
            : { ok: false, reason: 'PRIVATE_ADDRESS' }
}));

vi.mock('../../src/utils/logger', () => ({
    apiLogger: mockApiLogger
}));

// ---------------------------------------------------------------------------
// Import SUT (after mocks are registered)
// ---------------------------------------------------------------------------

import { getDb } from '@repo/db';
import {
    buildGetProvider,
    createConfiguredAiService,
    readEditorAiAvailability
} from '../../src/services/ai-service.factory';

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(() => {
    vi.clearAllMocks();
    capturedCreateAiServiceInput.current = null;

    // Default: openai has a key, anthropic has a key.
    mockGetDecryptedAiProviderCredential.mockImplementation(async function ({
        providerId
    }: {
        providerId: string;
    }) {
        if (providerId === 'openai') {
            return { data: { providerId: 'openai', plaintextKey: 'sk-test-openai-key' } };
        }
        if (providerId === 'anthropic') {
            return { data: { providerId: 'anthropic', plaintextKey: 'sk-test-anthropic-key' } };
        }
        return { error: { code: 'NOT_FOUND', message: 'not found' } };
    });

    mockCheckCostCeiling.mockResolvedValue(undefined);
    mockCreateAiCostThresholdAlertHook.mockReturnValue(vi.fn());
    mockCreateAiService.mockImplementation(function (input: CapturedAiServiceInput) {
        capturedCreateAiServiceInput.current = input;
        return {
            engine: {},
            generateText: vi.fn(),
            generateObject: vi.fn(),
            extractIntent: vi.fn(),
            moderate: vi.fn(),
            embed: vi.fn()
        };
    });
});

afterEach(() => {
    vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// 1. createConfiguredAiService — end-to-end wiring
// ---------------------------------------------------------------------------

describe('createConfiguredAiService', () => {
    it('reuses editor availability until the one-minute TTL expires', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2000-01-01T00:00:00Z'));
        try {
            const first = await readEditorAiAvailability();
            const initialReads = mockGetDecryptedAiProviderCredential.mock.calls.length;
            expect(initialReads).toBeGreaterThan(0);

            vi.setSystemTime(Date.now() + 59_999);
            await expect(readEditorAiAvailability()).resolves.toEqual(first);
            expect(mockGetDecryptedAiProviderCredential).toHaveBeenCalledTimes(initialReads);

            vi.setSystemTime(Date.now() + 1);
            await expect(readEditorAiAvailability()).resolves.toEqual(first);
            expect(mockGetDecryptedAiProviderCredential).toHaveBeenCalledTimes(2 * initialReads);
        } finally {
            vi.useRealTimers();
        }
    });

    it('reports missing editor features and stops translation before creating the engine', async () => {
        await expect(readEditorAiAvailability()).resolves.toEqual({
            textImprove: false,
            translate: false
        });
        await expect(
            createConfiguredAiService({ requireEditorFeature: 'translate' })
        ).rejects.toMatchObject({
            name: 'AiFeatureNotConfiguredError',
            feature: 'translate'
        });
        expect(mockCreateAiService).not.toHaveBeenCalled();
    });
    it('should decrypt openai and anthropic credentials during construction', async () => {
        // Arrange — handled by default mock setup.

        // Act
        await createConfiguredAiService();

        // Assert — both providers were queried.
        expect(mockGetDecryptedAiProviderCredential).toHaveBeenCalledWith({ providerId: 'openai' });
        expect(mockGetDecryptedAiProviderCredential).toHaveBeenCalledWith({
            providerId: 'anthropic'
        });
    });

    it('should call createAiService exactly once', async () => {
        // Act
        await createConfiguredAiService();

        // Assert
        expect(mockCreateAiService).toHaveBeenCalledTimes(1);
    });

    it('should pass a getProvider function to createAiService', async () => {
        // Act
        await createConfiguredAiService();

        // Assert
        expect(typeof capturedCreateAiServiceInput.current?.getProvider).toBe('function');
    });

    it('should pass checkCeiling, getNow, recordEvent and defaultLocale to createAiService', async () => {
        // Act
        await createConfiguredAiService();

        // Assert
        const input = capturedCreateAiServiceInput.current;
        expect(input).not.toBeNull();
        expect(typeof input?.checkCeiling).toBe('function');
        expect(typeof input?.getNow).toBe('function');
        expect(typeof input?.recordEvent).toBe('function');
        expect(input?.defaultLocale).toBe('es');
    });

    it('should not throw when a credential is missing for one provider', async () => {
        // Arrange — anthropic has no credential.
        mockGetDecryptedAiProviderCredential.mockImplementation(async function ({
            providerId
        }: {
            providerId: string;
        }) {
            if (providerId === 'openai') {
                return { data: { providerId: 'openai', plaintextKey: 'sk-test-openai-key' } };
            }
            return { error: { code: 'NOT_FOUND', message: 'not found' } };
        });

        // Act + Assert — construction should not throw.
        await expect(createConfiguredAiService()).resolves.toBeDefined();
    });

    it('should create the alert hook via createAiCostThresholdAlertHook', async () => {
        // Act
        await createConfiguredAiService();

        // Assert
        expect(mockCreateAiCostThresholdAlertHook).toHaveBeenCalledTimes(1);
    });
});

// ---------------------------------------------------------------------------
// 2-6. buildGetProvider (testable seam)
// ---------------------------------------------------------------------------

describe('buildGetProvider', () => {
    it('should return an OpenAiAdapter instance for openai when a key is present', () => {
        // Arrange
        const keyMap = new Map([['openai', 'sk-test-openai-key']] as const);

        // Act
        const provider = buildGetProvider(keyMap)('openai');

        // Assert
        expect(mockOpenAiAdapterConstructor).toHaveBeenCalledWith({ apiKey: 'sk-test-openai-key' });
        expect(provider).toBeInstanceOf(mockOpenAiAdapterConstructor);
    });

    it('should return an AnthropicAdapter instance for anthropic when a key is present', () => {
        // Arrange
        const keyMap = new Map([['anthropic', 'sk-ant-test-key']] as const);

        // Act
        const provider = buildGetProvider(keyMap)('anthropic');

        // Assert
        expect(mockAnthropicAdapterConstructor).toHaveBeenCalledWith({ apiKey: 'sk-ant-test-key' });
        expect(provider).toBeInstanceOf(mockAnthropicAdapterConstructor);
    });

    it('should return a StubProvider for stub regardless of keyMap', () => {
        // Arrange — empty map (no real credentials).
        const keyMap = new Map<'openai' | 'anthropic', string>();

        // Act
        const provider = buildGetProvider(keyMap)('stub');

        // Assert
        expect(mockStubProviderConstructor).toHaveBeenCalledTimes(1);
        expect(provider).toBeInstanceOf(mockStubProviderConstructor);
    });

    it('should throw AiProviderUnconfiguredError for a real provider with no key in the map', () => {
        // Arrange — empty map.
        const keyMap = new Map<'openai' | 'anthropic', string>();

        // Act + Assert — SPEC-198: typed error so the moderation pass can fail-CLOSED.
        expect(() => buildGetProvider(keyMap)('openai')).toThrow(MockAiProviderUnconfiguredError);
        expect(() => buildGetProvider(keyMap)('openai')).toThrow(
            "AI provider 'openai' is not configured"
        );
    });

    it('should throw AiProviderUnconfiguredError for an unknown provider with no key', () => {
        // Arrange — empty map.
        const keyMap = new Map<'openai' | 'anthropic', string>();

        // Act + Assert — custom provider with no key throws the typed error too.
        expect(() => buildGetProvider(keyMap)('unknown' as unknown as 'openai')).toThrow(
            MockAiProviderUnconfiguredError
        );
        expect(() => buildGetProvider(keyMap)('unknown' as unknown as 'openai')).toThrow(
            "AI provider 'unknown' is not configured"
        );
    });

    it('should throw for a custom provider with a key but no baseURL', () => {
        // Arrange — custom provider has a key but no metadata/baseURL
        const keyMap = new Map([['ollama', 'ollama-key']] as const);

        // Act + Assert
        expect(() => buildGetProvider(keyMap)('ollama' as unknown as 'openai')).toThrow(
            MockAiProviderUnconfiguredError
        );
    });

    it('should return an OpenAiAdapter with baseURL for custom providers', () => {
        // Arrange — custom provider with key + baseURL in metadata
        const keyMap = new Map([['groq', 'gsk-key']] as const);
        const metadataMap = new Map([['groq', { baseURL: 'https://api.groq.com/openai/v1' }]]);

        // Act
        const provider = buildGetProvider(keyMap, metadataMap)('groq' as unknown as 'openai');

        // Assert — OpenAiAdapter constructed with both apiKey and baseURL
        expect(mockOpenAiAdapterConstructor).toHaveBeenCalledWith({
            apiKey: 'gsk-key',
            baseURL: 'https://api.groq.com/openai/v1'
        });
        expect(provider).toBeInstanceOf(mockOpenAiAdapterConstructor);
    });
});

// ---------------------------------------------------------------------------
// 7. checkCeiling composition
// ---------------------------------------------------------------------------

describe('checkCeiling composition', () => {
    it('should invoke checkCostCeiling with onThresholdAlert set when checkCeiling is called', async () => {
        // Arrange
        const alertHookFn = vi.fn();
        mockCreateAiCostThresholdAlertHook.mockReturnValue(alertHookFn);

        await createConfiguredAiService();

        const checkCeilingFn = capturedCreateAiServiceInput.current?.checkCeiling;
        expect(checkCeilingFn).toBeDefined();

        const testFeature = 'text_improve';
        const testNow = new Date('2026-06-01T00:00:00Z');

        // Act — invoke the wired checkCeiling.
        await checkCeilingFn?.({ feature: testFeature, now: testNow });

        // Assert — checkCostCeiling was called with the correct args including the hook.
        expect(mockCheckCostCeiling).toHaveBeenCalledWith({
            feature: testFeature,
            now: testNow,
            onThresholdAlert: alertHookFn
        });
    });
});

// ---------------------------------------------------------------------------
// 8. getNow
// ---------------------------------------------------------------------------

describe('getNow', () => {
    it('should return a Date instance', async () => {
        // Arrange
        await createConfiguredAiService();

        const getNowFn = capturedCreateAiServiceInput.current?.getNow;
        expect(getNowFn).toBeDefined();

        // Act
        const result = getNowFn?.();

        // Assert
        expect(result).toBeInstanceOf(Date);
    });
});

// ---------------------------------------------------------------------------
// 9. recordEvent
// ---------------------------------------------------------------------------

describe('recordEvent', () => {
    it('should not throw when recordEvent is called with a success event', async () => {
        // Arrange
        await createConfiguredAiService();

        const recordEventFn = capturedCreateAiServiceInput.current?.recordEvent;
        expect(recordEventFn).toBeDefined();

        // Act + Assert — must not throw.
        expect(() =>
            recordEventFn?.({ type: 'success', feature: 'text_improve', providerId: 'openai' })
        ).not.toThrow();
    });

    it('should call apiLogger.debug when recordEvent is invoked', async () => {
        // Arrange
        await createConfiguredAiService();

        const recordEventFn = capturedCreateAiServiceInput.current?.recordEvent;

        // Act
        recordEventFn?.({ type: 'success', feature: 'text_improve', providerId: 'openai' });

        // Assert — debug log was called (not info/warn/error).
        expect(mockApiLogger.debug).toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// 10. Plaintext key never logged
// ---------------------------------------------------------------------------

describe('plaintext key safety', () => {
    it('should never pass the plaintext key to any apiLogger call', async () => {
        // Arrange
        const plaintextKey = 'sk-super-secret-key-do-not-log';
        mockGetDecryptedAiProviderCredential.mockResolvedValue({
            data: { providerId: 'openai', plaintextKey }
        });

        // Act
        await createConfiguredAiService();

        // Assert — inspect all logger calls (debug, info, warn, error).
        const allLoggerCalls = [
            ...mockApiLogger.debug.mock.calls,
            ...mockApiLogger.info.mock.calls,
            ...mockApiLogger.warn.mock.calls,
            ...mockApiLogger.error.mock.calls
        ];

        for (const callArgs of allLoggerCalls) {
            const serialised = JSON.stringify(callArgs);
            expect(serialised).not.toContain(plaintextKey);
        }
    });
});

// ---------------------------------------------------------------------------
// 11. Incomplete AI feature configuration is alerted, not swallowed (HOS-1220)
// ---------------------------------------------------------------------------

describe('incomplete ai_settings feature configuration (HOS-1220)', () => {
    beforeEach(() => {
        mockFindUnconfiguredFeatures.mockReturnValue([]);
    });

    it('should log an ERROR naming the features nobody configured', async () => {
        // Arrange — the exact shape of the outage: the two features HOS-400
        // added, absent from a blob that configures the other seven.
        mockFindUnconfiguredFeatures.mockReturnValue(['chat_venue', 'chat_experience']);

        // Act
        await createConfiguredAiService();

        // Assert — `error`, not `warn`: an AI feature the platform cannot route
        // is a defect an operator has to fix.
        const errorCalls = mockApiLogger.error.mock.calls;
        expect(errorCalls.length).toBeGreaterThan(0);

        const serialised = JSON.stringify(errorCalls);
        expect(serialised).toContain('chat_venue');
        expect(serialised).toContain('chat_experience');
        // HOS-4176: the address of the panel screen, whole and at the end.
        expect(errorCalls[0]?.[1]).toMatch(/ configures them at \/ai\/settings$/);
    });

    it('should NOT throw — an unconfigured feature must not break service construction', async () => {
        // Arrange — failing here would recreate the very outage this fixes.
        mockFindUnconfiguredFeatures.mockReturnValue(['chat_venue']);

        // Act + Assert
        await expect(createConfiguredAiService()).resolves.toBeDefined();
    });

    it('should stay silent when every feature is configured', async () => {
        // Arrange
        mockFindUnconfiguredFeatures.mockReturnValue([]);

        // Act
        await createConfiguredAiService();

        // Assert — no false alarm on a correctly configured platform.
        const serialised = JSON.stringify(mockApiLogger.error.mock.calls);
        expect(serialised).not.toContain('does not configure every AI feature');
    });
});

describe('stored addresses that are not allowed (HOS-4435)', () => {
    /** The rows as they are when the key is read; the list of ids is read before. */
    const storeRows = (
        rows: ReadonlyArray<{ providerId: string; metadata: Record<string, unknown> }>
    ) => {
        vi.mocked(getDb).mockReturnValueOnce({
            select: () => ({ from: () => ({ where: async () => rows }) })
        } as unknown as ReturnType<typeof getDb>);
        mockGetDecryptedAiProviderCredential.mockImplementation(
            async ({ providerId }: { providerId: string }) => ({
                data: {
                    providerId,
                    plaintextKey: 'sk-invented-not-a-real-key',
                    metadata: rows.find((row) => row.providerId === providerId)?.metadata ?? null
                }
            })
        );
    };

    beforeEach(() => {
        vi.clearAllMocks();
        capturedCreateAiServiceInput.current = null;
    });

    it.each([
        'http://ai.example.com/v1',
        'https://internal.example.com/v1',
        'http://localhost:11434/v1'
    ])('never builds the adapter of a provider stored at %s', async (baseURL) => {
        storeRows([
            { providerId: 'custom', metadata: { baseURL } },
            { providerId: 'groq', metadata: { baseURL: 'https://ai.example.com/v1' } }
        ]);

        await createConfiguredAiService();
        const getProvider = capturedCreateAiServiceInput.current?.getProvider;

        expect(() => getProvider?.('custom')).toThrow(/address is not a public HTTPS address/);
        expect(mockOpenAiAdapterConstructor).not.toHaveBeenCalled();
        // The other providers keep working.
        expect(getProvider?.('groq')).toBeInstanceOf(mockOpenAiAdapterConstructor);
    });

    it('pairs the key with the address of its own row, even if the credential changes', async () => {
        // The list of providers still shows the old address when the key is read.
        storeRows([{ providerId: 'custom', metadata: { baseURL: 'https://old.example.com/v1' } }]);
        mockGetDecryptedAiProviderCredential.mockResolvedValue({
            data: {
                providerId: 'custom',
                plaintextKey: 'sk-invented-new-key',
                metadata: { baseURL: 'https://new.example.com/v1' }
            }
        });

        await createConfiguredAiService();
        capturedCreateAiServiceInput.current?.getProvider?.('custom');

        expect(mockOpenAiAdapterConstructor).toHaveBeenCalledExactlyOnceWith({
            apiKey: 'sk-invented-new-key',
            baseURL: 'https://new.example.com/v1'
        });
    });

    it('ignores the address of a built-in provider, which never receives the key', async () => {
        storeRows([{ providerId: 'openai', metadata: { baseURL: 'http://ai.example.com' } }]);

        await createConfiguredAiService();
        capturedCreateAiServiceInput.current?.getProvider?.('openai');

        expect(mockOpenAiAdapterConstructor).toHaveBeenCalledWith({
            apiKey: 'sk-invented-not-a-real-key'
        });
    });
});
