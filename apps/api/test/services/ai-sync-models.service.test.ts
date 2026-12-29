/**
 * Tests for the sync-models orchestration service (HOS-94, T-008).
 *
 * ## Coverage
 *
 * 1. Happy path: decrypt → fetch → filter → merge → result validates against
 *    `AiSyncModelsResultSchema`.
 * 2. `baseURL` from the credential's `metadata` is forwarded to
 *    `listProviderModels`.
 * 3. Fetcher warnings propagate into the service's `warnings` field.
 * 4. No active credential → the vault's own error (`NOT_FOUND`) passes
 *    through unchanged.
 * 5. Fetcher throws `ListModelsAuthError` → mapped to
 *    `ServiceErrorCode.VALIDATION_ERROR` (HTTP 400 — a rejected key is a
 *    client/config error, not a 5xx server fault).
 * 6. Fetcher throws `ListModelsUpstreamError` → mapped to
 *    `ServiceErrorCode.SERVICE_UNAVAILABLE` (the "SYNC_MODELS_FAILED"-style
 *    bucket — see the service's module doc for why no dedicated
 *    `ServiceErrorCode` was added).
 * 7. R-5 secret hygiene: the decrypted API key never appears in the returned
 *    success object nor in any thrown/mapped error's message.
 * 8. `hiddenModelIds` (owner follow-up) is populated from the filter's
 *    `hiddenIds` and omitted entirely when nothing was denylisted.
 *
 * @module test/services/ai-sync-models.service
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoisted mock state (vi.hoisted runs before vi.mock factories)
// ---------------------------------------------------------------------------

const { mockListProviderModels, mockGetDecryptedAiProviderCredential, mockApiLogger } = vi.hoisted(
    () => {
        const mockListProviderModels = vi.fn();
        const mockGetDecryptedAiProviderCredential = vi.fn();
        const mockApiLogger = {
            info: vi.fn(),
            warn: vi.fn(),
            debug: vi.fn(),
            error: vi.fn()
        };

        return {
            mockListProviderModels,
            mockGetDecryptedAiProviderCredential,
            mockApiLogger
        };
    }
);

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('@repo/ai-core', async (importOriginal) => {
    // Keep the real ListModelsError subclasses so `instanceof` checks in the
    // service under test work correctly — only `listProviderModels` itself
    // is replaced with a controllable mock.
    const actual = await importOriginal<typeof import('@repo/ai-core')>();
    return {
        ...actual,
        listProviderModels: mockListProviderModels
    };
});

// The address comes with the key: a second read could belong to another credential.
const mockGetDb = vi.hoisted(() => vi.fn());
vi.mock('@repo/db', () => ({ getDb: mockGetDb }));

vi.mock('../../src/services/ai-credential-vault.service.js', () => ({
    getDecryptedAiProviderCredential: mockGetDecryptedAiProviderCredential
}));

// The global setup replaces the package with a mock whose `ServiceError` keeps no reason.
vi.mock('@repo/service-core', async (importOriginal) =>
    importOriginal<typeof import('@repo/service-core')>()
);

// The address checks have their own suite; here only which addresses reach them.
vi.mock('@repo/utils/safe-fetch', () => ({
    checkExternalUrl: async ({ url }: { url: string }) =>
        url.startsWith('https://') && !url.includes('internal')
            ? { ok: true }
            : { ok: false, reason: 'PRIVATE_ADDRESS' },
    safeExternalFetch: vi.fn()
}));

vi.mock('../../src/utils/logger.js', () => ({
    apiLogger: mockApiLogger
}));

// ---------------------------------------------------------------------------
// Import SUT (after mocks)
// ---------------------------------------------------------------------------

import { AiProviderModelSchema, AiSyncModelsResultSchema, ServiceErrorCode } from '@repo/schemas';
import { localListModelsTransport } from '../../src/services/ai-provider-fetch';
import {
    syncAiProviderModels,
    syncAiProviderModelsPreflight
} from '../../src/services/ai-sync-models.service';
import { env } from '../../src/utils/env';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const PROVIDER_ID = 'openai';
const PLAINTEXT_KEY = 'sk-live-test-key-do-not-log-or-return';

function resetAllMocks(): void {
    vi.clearAllMocks();

    mockGetDecryptedAiProviderCredential.mockResolvedValue({
        data: { providerId: PROVIDER_ID, plaintextKey: PLAINTEXT_KEY }
    });

    mockListProviderModels.mockResolvedValue({
        ids: ['gpt-4o', 'text-embedding-3-large']
    });
}

beforeEach(() => {
    resetAllMocks();
});

afterEach(() => {
    vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('syncAiProviderModels', () => {
    describe('happy path', () => {
        it('should decrypt, fetch, filter, and merge into a schema-valid result', async () => {
            // Arrange — fixture already set in beforeEach.

            // Act
            const result = await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            expect(result.error).toBeUndefined();
            expect(result.data).toBeDefined();

            const parsed = AiSyncModelsResultSchema.safeParse(result.data);
            expect(parsed.success).toBe(true);

            expect(result.data?.providerId).toBe(PROVIDER_ID);
            // text-embedding-3-large is denylisted by the T-006 filter — must
            // not appear anywhere in the merged output.
            expect(result.data?.models.some((m) => m.id === 'text-embedding-3-large')).toBe(false);
            // ...and must instead be reported in hiddenModelIds (owner follow-up).
            expect(result.data?.hiddenModelIds).toEqual(['text-embedding-3-large']);
            // gpt-4o is a confident chat match and part of the curated OpenAI
            // catalog — expect it present, annotated 'both'.
            const gpt4o = result.data?.models.find((m) => m.id === 'gpt-4o');
            expect(gpt4o).toBeDefined();
            for (const model of result.data?.models ?? []) {
                expect(AiProviderModelSchema.safeParse(model).success).toBe(true);
            }
        });

        it('should omit hiddenModelIds from the result when nothing was denylisted', async () => {
            // Arrange
            mockListProviderModels.mockResolvedValue({ ids: ['gpt-4o'] });

            // Act
            const result = await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            expect(result.data?.hiddenModelIds).toBeUndefined();
        });

        it('should call listProviderModels with the decrypted apiKey and providerId', async () => {
            // Act
            await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            expect(mockListProviderModels).toHaveBeenCalledWith(
                expect.objectContaining({ providerId: PROVIDER_ID, apiKey: PLAINTEXT_KEY })
            );
        });

        it('should forward metadata.baseURL from the stored credential to listProviderModels', async () => {
            // Arrange
            mockGetDecryptedAiProviderCredential.mockResolvedValue({
                data: {
                    providerId: PROVIDER_ID,
                    plaintextKey: PLAINTEXT_KEY,
                    metadata: { baseURL: 'https://custom.example.com/v1' }
                }
            });

            // Act
            await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            expect(mockListProviderModels).toHaveBeenCalledWith(
                expect.objectContaining({ baseURL: 'https://custom.example.com/v1' })
            );
        });

        it('should omit baseURL from the fetch input when metadata has none', async () => {
            // Act
            await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            const callArgs = mockListProviderModels.mock.calls[0]?.[0];
            expect(callArgs).toBeDefined();
            expect(Object.hasOwn(callArgs, 'baseURL')).toBe(false);
        });

        it('should propagate fetcher warnings into the result', async () => {
            // Arrange
            mockListProviderModels.mockResolvedValue({
                ids: ['gpt-4o'],
                warnings: ['Skipped a model entry with a missing or non-string "id" field.']
            });

            // Act
            const result = await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            expect(result.data?.warnings).toEqual([
                'Skipped a model entry with a missing or non-string "id" field.'
            ]);
        });

        it('should omit warnings from the result when the fetcher reports none', async () => {
            // Act
            const result = await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            expect(result.data?.warnings).toBeUndefined();
        });
    });

    describe('no active credential', () => {
        it('should pass through the vault NOT_FOUND error unchanged', async () => {
            // Arrange
            mockGetDecryptedAiProviderCredential.mockResolvedValue({
                error: {
                    code: ServiceErrorCode.NOT_FOUND,
                    message: `No active credential found for provider '${PROVIDER_ID}'`
                }
            });

            // Act
            const result = await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            expect(result.data).toBeUndefined();
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(mockListProviderModels).not.toHaveBeenCalled();
        });
    });

    describe('fetcher failures', () => {
        it('should map an auth error (invalid/expired key) to VALIDATION_ERROR (HTTP 400)', async () => {
            // Arrange
            const { ListModelsAuthError } = await import('@repo/ai-core');
            mockListProviderModels.mockRejectedValue(new ListModelsAuthError(PROVIDER_ID, 401));

            // Act
            const result = await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            expect(result.data).toBeUndefined();
            expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
            expect(result.error?.message).not.toContain(PLAINTEXT_KEY);
        });

        it('should map an upstream failure to SERVICE_UNAVAILABLE (SYNC_MODELS_FAILED-style)', async () => {
            // Arrange
            const { ListModelsUpstreamError } = await import('@repo/ai-core');
            mockListProviderModels.mockRejectedValue(
                new ListModelsUpstreamError(PROVIDER_ID, 500, 'HTTP 500 Internal Server Error')
            );

            // Act
            const result = await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            expect(result.data).toBeUndefined();
            expect(result.error?.code).toBe(ServiceErrorCode.SERVICE_UNAVAILABLE);
            expect(result.error?.message).not.toContain(PLAINTEXT_KEY);
        });

        it('should map a rate-limit failure to SERVICE_UNAVAILABLE', async () => {
            // Arrange
            const { ListModelsRateLimitError } = await import('@repo/ai-core');
            mockListProviderModels.mockRejectedValue(new ListModelsRateLimitError(PROVIDER_ID));

            // Act
            const result = await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            expect(result.error?.code).toBe(ServiceErrorCode.SERVICE_UNAVAILABLE);
        });

        it('should map an unexpected non-ListModelsError to INTERNAL_ERROR', async () => {
            // Arrange
            mockListProviderModels.mockRejectedValue(new Error('totally unexpected'));

            // Act
            const result = await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            expect(result.error?.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
        });
    });

    describe('secret hygiene (R-5)', () => {
        it('should never include the plaintext apiKey in the success result', async () => {
            // Act
            const result = await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            const serialized = JSON.stringify(result);
            expect(serialized).not.toContain(PLAINTEXT_KEY);
        });

        it('should never log the plaintext apiKey on any logger call', async () => {
            // Arrange
            const { ListModelsAuthError } = await import('@repo/ai-core');
            mockListProviderModels.mockRejectedValue(new ListModelsAuthError(PROVIDER_ID, 401));

            // Act
            await syncAiProviderModels({ providerId: PROVIDER_ID });

            // Assert
            const allCalls = [
                ...mockApiLogger.info.mock.calls,
                ...mockApiLogger.warn.mock.calls,
                ...mockApiLogger.debug.mock.calls,
                ...mockApiLogger.error.mock.calls
            ];
            const serializedCalls = JSON.stringify(allCalls);
            expect(serializedCalls).not.toContain(PLAINTEXT_KEY);
        });
    });
});

// ---------------------------------------------------------------------------
// syncAiProviderModelsPreflight (BETA-129 part 1)
// ---------------------------------------------------------------------------

describe('syncAiProviderModelsPreflight', () => {
    it('should call listProviderModels with the raw caller-supplied key and providerId, skipping decrypt', async () => {
        // Act
        const result = await syncAiProviderModelsPreflight({
            providerId: PROVIDER_ID,
            plaintextKey: PLAINTEXT_KEY
        });

        // Assert
        expect(result.error).toBeUndefined();
        expect(mockGetDecryptedAiProviderCredential).not.toHaveBeenCalled();
        expect(mockListProviderModels).toHaveBeenCalledWith(
            expect.objectContaining({ providerId: PROVIDER_ID, apiKey: PLAINTEXT_KEY })
        );
    });

    it('should forward a caller-supplied baseURL to listProviderModels without any DB lookup', async () => {
        // Act
        await syncAiProviderModelsPreflight({
            providerId: 'ollama',
            plaintextKey: PLAINTEXT_KEY,
            baseURL: 'https://ollama.example.com'
        });

        // Assert
        expect(mockGetDb).not.toHaveBeenCalled();
        expect(mockListProviderModels).toHaveBeenCalledWith(
            expect.objectContaining({ baseURL: 'https://ollama.example.com' })
        );
    });

    it('should omit baseURL from the fetch input when the caller does not supply one', async () => {
        // Act
        await syncAiProviderModelsPreflight({
            providerId: PROVIDER_ID,
            plaintextKey: PLAINTEXT_KEY
        });

        // Assert
        const callArgs = mockListProviderModels.mock.calls[0]?.[0];
        expect(callArgs).toBeDefined();
        expect(Object.hasOwn(callArgs, 'baseURL')).toBe(false);
    });

    it('should run the same fetch -> filter -> merge pipeline as the stored-credential path', async () => {
        // Arrange
        mockListProviderModels.mockResolvedValue({
            ids: ['gpt-4o', 'text-embedding-3-large']
        });

        // Act
        const result = await syncAiProviderModelsPreflight({
            providerId: PROVIDER_ID,
            plaintextKey: PLAINTEXT_KEY
        });

        // Assert
        const parsed = AiSyncModelsResultSchema.safeParse(result.data);
        expect(parsed.success).toBe(true);
        expect(result.data?.models.some((m) => m.id === 'text-embedding-3-large')).toBe(false);
        expect(result.data?.hiddenModelIds).toEqual(['text-embedding-3-large']);
        expect(result.data?.models.some((m) => m.id === 'gpt-4o')).toBe(true);
    });

    it('should map an auth error to VALIDATION_ERROR without leaking the key', async () => {
        // Arrange
        const { ListModelsAuthError } = await import('@repo/ai-core');
        mockListProviderModels.mockRejectedValue(new ListModelsAuthError(PROVIDER_ID, 401));

        // Act
        const result = await syncAiProviderModelsPreflight({
            providerId: PROVIDER_ID,
            plaintextKey: PLAINTEXT_KEY
        });

        // Assert
        expect(result.data).toBeUndefined();
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.message).not.toContain(PLAINTEXT_KEY);
    });

    it('should map an upstream failure to SERVICE_UNAVAILABLE', async () => {
        // Arrange
        const { ListModelsUpstreamError } = await import('@repo/ai-core');
        mockListProviderModels.mockRejectedValue(
            new ListModelsUpstreamError(PROVIDER_ID, 500, 'HTTP 500 Internal Server Error')
        );

        // Act
        const result = await syncAiProviderModelsPreflight({
            providerId: PROVIDER_ID,
            plaintextKey: PLAINTEXT_KEY
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.SERVICE_UNAVAILABLE);
    });

    it('should never include the caller-supplied plaintext key in the success result or any logger call', async () => {
        // Act
        const result = await syncAiProviderModelsPreflight({
            providerId: PROVIDER_ID,
            plaintextKey: PLAINTEXT_KEY
        });

        // Assert
        expect(JSON.stringify(result)).not.toContain(PLAINTEXT_KEY);
        const allCalls = [
            ...mockApiLogger.info.mock.calls,
            ...mockApiLogger.warn.mock.calls,
            ...mockApiLogger.debug.mock.calls,
            ...mockApiLogger.error.mock.calls
        ];
        expect(JSON.stringify(allCalls)).not.toContain(PLAINTEXT_KEY);
    });
});

describe('the address is checked again before the key is sent (HOS-4435)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockListProviderModels.mockResolvedValue({ ids: ['gpt-4o'] });
    });

    const storeAt = (baseURL: string) =>
        mockGetDecryptedAiProviderCredential.mockResolvedValue({
            data: { providerId: 'custom', plaintextKey: PLAINTEXT_KEY, metadata: { baseURL } }
        });

    it.each([
        'http://ai.example.com/v1',
        'https://internal.example.com/v1',
        'http://localhost:11434'
    ])('refuses %s, stored or just typed, and requests nothing', async (baseURL) => {
        storeAt(baseURL);

        const results = [
            await syncAiProviderModels({ providerId: 'custom' }),
            await syncAiProviderModelsPreflight({
                providerId: 'custom',
                plaintextKey: PLAINTEXT_KEY,
                baseURL
            })
        ];

        for (const { error } of results) {
            expect(error).toMatchObject({
                code: ServiceErrorCode.VALIDATION_ERROR,
                reason: 'AI_PROVIDER_URL_NOT_ALLOWED'
            });
        }
        expect(mockListProviderModels).not.toHaveBeenCalled();
        const exposed = JSON.stringify([
            results,
            Object.values(mockApiLogger).map((log) => log.mock.calls)
        ]);
        expect(exposed).not.toContain(PLAINTEXT_KEY);
    });

    it('lists the models of an operator address through the pinned request', async () => {
        storeAt('https://ai.example.com/v1');

        await syncAiProviderModels({ providerId: 'custom' });

        expect(mockListProviderModels).toHaveBeenCalledOnce();
        expect(mockListProviderModels.mock.calls[0]?.[0].transport).toBeUndefined();
    });

    it.each([
        ['production', 'ollama'],
        ['test', 'ollama'],
        ['development', 'ollama'],
        ['production', 'custom'],
        ['test', 'custom'],
        ['development', 'custom']
    ] as const)('gates loopback in %s for %s', async (nodeEnv, providerId) => {
        const previous = env.NODE_ENV;
        Object.assign(env, { NODE_ENV: nodeEnv });
        try {
            const result = await syncAiProviderModelsPreflight({
                providerId,
                plaintextKey: PLAINTEXT_KEY,
                baseURL: 'http://localhost:11434'
            });
            if (nodeEnv === 'development') {
                expect(mockListProviderModels).toHaveBeenCalledExactlyOnceWith(
                    expect.objectContaining({ transport: localListModelsTransport })
                );
            } else {
                expect(result.error?.reason).toBe('AI_PROVIDER_URL_NOT_ALLOWED');
                expect(mockListProviderModels).not.toHaveBeenCalled();
            }
        } finally {
            Object.assign(env, { NODE_ENV: previous });
        }
    });

    it('sends the key only to the address of its own row, even if the credential changes', async () => {
        storeAt('https://ai.example.com/v1');
        // Whoever reads again finds the credential already moved to another server.
        mockGetDb.mockReturnValue({
            select: () => ({
                from: () => ({
                    where: () => ({
                        limit: async () => [{ metadata: { baseURL: 'https://other.example.com' } }]
                    })
                })
            })
        });

        await syncAiProviderModels({ providerId: 'custom' });

        expect(mockListProviderModels).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                apiKey: PLAINTEXT_KEY,
                baseURL: 'https://ai.example.com/v1'
            })
        );
        expect(mockGetDecryptedAiProviderCredential).toHaveBeenCalledOnce();
    });
});
