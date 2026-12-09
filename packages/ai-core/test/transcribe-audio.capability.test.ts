/**
 * `AiService.transcribeAudio` (HOS-2923): routing by the feature config, the
 * kill switch, the ceiling check, and the one metering row per call priced by
 * audio seconds. Config resolution is mocked; providers are stubs.
 */
import type { AiFeatureConfig } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAiService } from '../src/engine/ai-service.js';
import {
    AiCeilingHitError,
    AiFeatureDisabledError,
    AiNoEnabledProviderError
} from '../src/engine/errors.js';
import type { AiProvider } from '../src/index.js';
import { AnthropicAdapter, NotImplementedError, StubProvider } from '../src/providers/index.js';

vi.mock('../src/config/resolver.js', async (importOriginal) => {
    const original = await importOriginal<typeof import('../src/config/resolver.js')>();
    return {
        ...original,
        resolveConfig: vi.fn(),
        resolveFeatureConfig: vi.fn(),
        isFeatureKillSwitched: vi.fn()
    };
});

import * as configResolver from '../src/config/resolver.js';

const mockResolveConfig = configResolver.resolveConfig as ReturnType<typeof vi.fn>;
const mockResolveFeatureConfig = configResolver.resolveFeatureConfig as ReturnType<typeof vi.fn>;
const mockIsFeatureKillSwitched = configResolver.isFeatureKillSwitched as ReturnType<typeof vi.fn>;

const FEATURE_CONFIG: AiFeatureConfig = {
    enabled: true,
    primaryProvider: 'stub',
    fallbackChain: [],
    model: 'gpt-transcribe',
    params: {}
};

const AUDIO = new Uint8Array([79, 103, 103, 83]);

function buildMetering() {
    let t = 0;
    return {
        now: vi.fn(() => {
            t += 400;
            return new Date(Date.UTC(2026, 11, 9, 12, 0, 0, t));
        }),
        recordUsage: vi.fn(async () => ({})),
        checkCeiling: vi.fn(async () => undefined),
        onRecordError: vi.fn()
    };
}

function buildRequest(metering = buildMetering(), overrides: Record<string, unknown> = {}) {
    return {
        feature: 'whatsapp_transcription' as const,
        userId: 'user-1',
        audio: AUDIO,
        mediaType: 'audio/ogg',
        language: 'es',
        durationHintSeconds: 12.2,
        metering,
        ...overrides
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    mockResolveConfig.mockResolvedValue({ providers: {}, features: {} });
    mockResolveFeatureConfig.mockResolvedValue(FEATURE_CONFIG);
    mockIsFeatureKillSwitched.mockImplementation((cfg: AiFeatureConfig) => !cfg.enabled);
});

describe('AiService.transcribeAudio', () => {
    it('routes to the configured provider and model and returns the transcript', async () => {
        // Arrange
        const provider = new StubProvider({ transcript: 'hola' });
        const spy = vi.spyOn(provider, 'transcribeAudio');
        const getProvider = vi.fn((): AiProvider => provider);
        const service = createAiService({ getProvider });

        // Act
        const result = await service.transcribeAudio(buildRequest());

        // Assert
        expect(getProvider).toHaveBeenCalledWith('stub');
        expect(spy).toHaveBeenCalledWith(
            expect.objectContaining({ model: 'gpt-transcribe', language: 'es', audio: AUDIO })
        );
        expect(result).toEqual({
            text: 'hola',
            model: 'gpt-transcribe',
            provider: 'stub',
            durationSeconds: 12.2
        });
    });

    it('records one success row under the feature, priced by the duration hint', async () => {
        // Arrange
        const metering = buildMetering();
        const service = createAiService({ getProvider: () => new StubProvider() });

        // Act
        await service.transcribeAudio(buildRequest(metering));

        // Assert
        expect(metering.recordUsage).toHaveBeenCalledOnce();
        expect(metering.recordUsage).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 'user-1',
                feature: 'whatsapp_transcription',
                provider: 'stub',
                model: 'gpt-transcribe',
                promptTokens: 0,
                completionTokens: 0,
                audioSeconds: 12.2,
                latencyMs: 400,
                status: 'success'
            })
        );
    });

    it('prefers the duration the provider reports over the hint', async () => {
        // Arrange
        const metering = buildMetering();
        const provider = new StubProvider();
        vi.spyOn(provider, 'transcribeAudio').mockResolvedValue({
            text: 'hola',
            model: 'gpt-transcribe',
            durationSeconds: 9,
            usage: { promptTokens: 80, completionTokens: 5 }
        });
        const service = createAiService({ getProvider: () => provider });

        // Act
        const result = await service.transcribeAudio(buildRequest(metering));

        // Assert
        expect(result.durationSeconds).toBe(9);
        expect(result.usage).toEqual({ promptTokens: 80, completionTokens: 5 });
        expect(metering.recordUsage).toHaveBeenCalledWith(
            expect.objectContaining({ audioSeconds: 9, promptTokens: 80, completionTokens: 5 })
        );
    });

    it('records an error row and rethrows when the provider fails', async () => {
        // Arrange
        const metering = buildMetering();
        const provider = new StubProvider();
        vi.spyOn(provider, 'transcribeAudio').mockRejectedValue(new Error('upstream 500'));
        const service = createAiService({ getProvider: () => provider });

        // Act + Assert
        await expect(service.transcribeAudio(buildRequest(metering))).rejects.toThrow(
            'upstream 500'
        );
        expect(metering.recordUsage).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'error',
                feature: 'whatsapp_transcription',
                // Costed on the measured duration: a failed call may still be billed.
                audioSeconds: 12.2
            })
        );
    });

    it('still returns the transcript when recording usage fails', async () => {
        // Arrange
        const metering = buildMetering();
        metering.recordUsage.mockRejectedValue(new Error('db down'));
        const service = createAiService({
            getProvider: () => new StubProvider({ transcript: 'hola' })
        });

        // Act
        const result = await service.transcribeAudio(buildRequest(metering));

        // Assert
        expect(result.text).toBe('hola');
        expect(metering.onRecordError).toHaveBeenCalledOnce();
    });

    it('refuses when the feature is kill-switched, without calling a provider (AC-9)', async () => {
        // Arrange
        mockResolveFeatureConfig.mockResolvedValue({ ...FEATURE_CONFIG, enabled: false });
        const getProvider = vi.fn((): AiProvider => new StubProvider());
        const service = createAiService({ getProvider });

        // Act + Assert
        await expect(service.transcribeAudio(buildRequest())).rejects.toBeInstanceOf(
            AiFeatureDisabledError
        );
        expect(getProvider).not.toHaveBeenCalled();
    });

    it('propagates a ceiling hit before calling a provider (AC-9)', async () => {
        // Arrange
        const metering = buildMetering();
        metering.checkCeiling.mockRejectedValue(
            new AiCeilingHitError({ scope: 'global', spentMicroUsd: 10, ceilingMicroUsd: 5 })
        );
        const getProvider = vi.fn((): AiProvider => new StubProvider());
        const service = createAiService({ getProvider });

        // Act + Assert
        await expect(service.transcribeAudio(buildRequest(metering))).rejects.toBeInstanceOf(
            AiCeilingHitError
        );
        expect(metering.checkCeiling).toHaveBeenCalledWith(
            expect.objectContaining({ feature: 'whatsapp_transcription' })
        );
        expect(getProvider).not.toHaveBeenCalled();
        expect(metering.recordUsage).not.toHaveBeenCalled();
    });

    it('skips a disabled provider and fails when none is left', async () => {
        // Arrange
        mockResolveConfig.mockResolvedValue({ providers: { stub: { enabled: false } } });
        const service = createAiService({ getProvider: () => new StubProvider() });

        // Act + Assert
        await expect(service.transcribeAudio(buildRequest())).rejects.toBeInstanceOf(
            AiNoEnabledProviderError
        );
    });

    it('refuses a routed provider without speech-to-text', async () => {
        // Arrange
        const service = createAiService({
            getProvider: () => new AnthropicAdapter({ apiKey: 'test-key' })
        });

        // Act + Assert
        await expect(service.transcribeAudio(buildRequest())).rejects.toBeInstanceOf(
            NotImplementedError
        );
    });
});
