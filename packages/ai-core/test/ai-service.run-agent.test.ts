import type { AiFeatureConfig } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AiFeatureNotConfiguredError } from '../src/config/index.js';
import { createAiService } from '../src/engine/ai-service.js';
import { AiCeilingHitError, AiMeteringRequiredError } from '../src/engine/errors.js';
import type { AiProvider, AiToolDefinition } from '../src/index.js';
import { NotImplementedError, StubProvider } from '../src/providers/index.js';

/**
 * `AiService.runAgent` (HOS-2185 T-007): resolves the provider and model for
 * the feature, honours the kill-switches and delegates to the run-agent
 * capability, including its per-step metering.
 */

vi.mock('../src/storage/prompt.storage.js', () => ({
    getActivePrompt: vi.fn().mockResolvedValue({ content: null, row: null })
}));

vi.mock('../src/config/resolver.js', async (importOriginal) => {
    const original = await importOriginal<typeof import('../src/config/resolver.js')>();
    return {
        ...original,
        resolveConfig: vi.fn(),
        resolveFeatureConfig: vi.fn(),
        getProviderOrder: vi.fn(),
        isFeatureKillSwitched: vi.fn()
    };
});

import * as configResolver from '../src/config/resolver.js';

const mockResolveConfig = configResolver.resolveConfig as ReturnType<typeof vi.fn>;
const mockResolveFeatureConfig = configResolver.resolveFeatureConfig as ReturnType<typeof vi.fn>;
const mockIsFeatureKillSwitched = configResolver.isFeatureKillSwitched as ReturnType<typeof vi.fn>;
const mockGetProviderOrder = configResolver.getProviderOrder as ReturnType<typeof vi.fn>;

const NOW = new Date('2026-12-05T12:00:00.000Z');

const FEATURE_CONFIG: AiFeatureConfig = {
    enabled: true,
    primaryProvider: 'stub',
    fallbackChain: [],
    model: 'configured-model',
    params: {}
};

const statsTool = {
    name: 'get_listing_stats',
    description: 'Returns the stats of one listing.',
    inputSchema: z.object({ listingId: z.string() }),
    execute: async () => ({ output: { views: 42 } })
} as AiToolDefinition;

const SCRIPT = [
    { toolCalls: [{ name: 'get_listing_stats', input: { listingId: 'a' } }] },
    { toolCalls: [{ name: 'get_listing_stats', input: { listingId: 'b' } }] },
    { text: 'Listo.' }
] as const;

const buildMetering = () => ({
    stepFeature: 'whatsapp_assistant_step' as const,
    now: () => NOW,
    recordUsage: vi.fn(async () => ({}) as never),
    checkCeiling: vi.fn(async () => undefined)
});

const buildRequest = (overrides: Record<string, unknown> = {}) => ({
    feature: 'whatsapp_assistant' as const,
    locale: 'es' as const,
    userId: 'user-1',
    system: 'You are the Hospeda assistant.',
    messages: [{ role: 'user' as const, content: 'Cuantas visitas tuve?' }],
    tools: [statsTool],
    maxSteps: 5,
    metering: buildMetering(),
    ...overrides
});

beforeEach(() => {
    vi.clearAllMocks();
    mockResolveConfig.mockResolvedValue({ providers: {}, features: {} });
    mockResolveFeatureConfig.mockResolvedValue(FEATURE_CONFIG);
    mockIsFeatureKillSwitched.mockImplementation((cfg: AiFeatureConfig) => !cfg.enabled);
    mockGetProviderOrder.mockImplementation(
        ({ featureConfig }: { featureConfig: AiFeatureConfig }) => ({
            providers: [featureConfig.primaryProvider, ...featureConfig.fallbackChain]
        })
    );
});

describe('AiService.runAgent', () => {
    it('should resolve the provider for the feature and return the capability result', async () => {
        // Arrange
        const provider = new StubProvider({ agentScript: SCRIPT });
        const getProvider = vi.fn(() => provider);
        const service = createAiService({ getProvider });

        // Act
        const result = await service.runAgent(buildRequest());

        // Assert
        expect(getProvider).toHaveBeenCalledWith('stub');
        expect(mockResolveFeatureConfig).toHaveBeenCalledWith({ feature: 'whatsapp_assistant' });
        expect(result.blocked).toBe(false);
        if (result.blocked) return;
        expect(result.text).toBe('Listo.');
        expect(result.toolCalls).toHaveLength(2);
        expect(result.outcome).toBe('completed');
    });

    it('should hand the configured model to the provider when the caller sets none', async () => {
        // Arrange
        const provider = new StubProvider({ agentScript: SCRIPT });
        const spy = vi.spyOn(provider, 'runAgent');
        const service = createAiService({ getProvider: () => provider });

        // Act
        await service.runAgent(buildRequest());

        // Assert
        expect(spy.mock.calls[0]?.[0].model).toBe('configured-model');
    });

    it('should keep the caller model over the configured one', async () => {
        // Arrange
        const provider = new StubProvider({ agentScript: SCRIPT });
        const spy = vi.spyOn(provider, 'runAgent');
        const service = createAiService({ getProvider: () => provider });

        // Act
        await service.runAgent(buildRequest({ model: 'caller-model' }));

        // Assert
        expect(spy.mock.calls[0]?.[0].model).toBe('caller-model');
    });

    it('should default the locale to the service default when omitted', async () => {
        // Arrange
        const provider = new StubProvider({ agentScript: SCRIPT });
        const spy = vi.spyOn(provider, 'runAgent');
        const service = createAiService({ getProvider: () => provider, defaultLocale: 'pt' });

        // Act
        await service.runAgent(buildRequest({ locale: undefined }));

        // Assert
        expect(spy.mock.calls[0]?.[0].locale).toBe('pt');
    });

    it('should propagate AiFeatureNotConfiguredError like generateText', async () => {
        // Arrange
        mockResolveFeatureConfig.mockRejectedValue(
            new AiFeatureNotConfiguredError('whatsapp_assistant')
        );
        const service = createAiService({ getProvider: () => new StubProvider() });

        // Act + Assert
        await expect(service.runAgent(buildRequest())).rejects.toThrow(AiFeatureNotConfiguredError);
    });

    it('should throw AiFeatureDisabledError and never call the provider when kill-switched', async () => {
        // Arrange
        mockResolveFeatureConfig.mockResolvedValue({ ...FEATURE_CONFIG, enabled: false });
        const getProvider = vi.fn(() => new StubProvider({ agentScript: SCRIPT }));
        const service = createAiService({ getProvider });

        // Act + Assert
        await expect(service.runAgent(buildRequest())).rejects.toMatchObject({
            name: 'AiFeatureDisabledError'
        });
        expect(getProvider).not.toHaveBeenCalled();
    });

    it('should skip a provider disabled in the providers map', async () => {
        // Arrange
        mockResolveFeatureConfig.mockResolvedValue({
            ...FEATURE_CONFIG,
            primaryProvider: 'openai',
            fallbackChain: ['stub']
        });
        mockResolveConfig.mockResolvedValue({
            providers: { openai: { enabled: false } },
            features: {}
        });
        const provider = new StubProvider({ agentScript: SCRIPT });
        const getProvider = vi.fn(() => provider);
        const service = createAiService({ getProvider });

        // Act
        await service.runAgent(buildRequest());

        // Assert
        expect(getProvider).toHaveBeenCalledTimes(1);
        expect(getProvider).toHaveBeenCalledWith('stub');
    });

    it('should throw AiNoEnabledProviderError when every provider is disabled', async () => {
        // Arrange
        mockResolveConfig.mockResolvedValue({
            providers: { stub: { enabled: false } },
            features: {}
        });
        const service = createAiService({ getProvider: () => new StubProvider() });

        // Act + Assert
        await expect(service.runAgent(buildRequest())).rejects.toMatchObject({
            name: 'AiNoEnabledProviderError'
        });
    });

    it('should throw NotImplementedError when the provider cannot run agents', async () => {
        // Arrange
        const withoutAgents = { id: 'stub' } as unknown as AiProvider;
        const service = createAiService({ getProvider: () => withoutAgents });

        // Act + Assert
        await expect(service.runAgent(buildRequest())).rejects.toThrow(NotImplementedError);
    });

    it('should not retry or fall back after the loop already ran tools', async () => {
        // Arrange
        mockResolveFeatureConfig.mockResolvedValue({
            ...FEATURE_CONFIG,
            fallbackChain: ['openai']
        });
        const failing = new StubProvider({ agentScript: SCRIPT });
        const boom = Object.assign(new Error('rate limited'), { statusCode: 429 });
        const spy = vi.spyOn(failing, 'runAgent').mockRejectedValue(boom);
        const getProvider = vi.fn(() => failing);
        const service = createAiService({ getProvider });

        // Act
        await expect(service.runAgent(buildRequest())).rejects.toBe(boom);

        // Assert
        expect(spy).toHaveBeenCalledTimes(1);
        expect(getProvider).toHaveBeenCalledTimes(1);
    });

    it('should run the pre-loop ceiling check under the feature when configured', async () => {
        // Arrange
        const checkCeiling = vi.fn().mockRejectedValue(
            new AiCeilingHitError({
                feature: 'whatsapp_assistant',
                scope: 'feature',
                spentMicroUsd: 2,
                ceilingMicroUsd: 1
            })
        );
        const getProvider = vi.fn(() => new StubProvider({ agentScript: SCRIPT }));
        const service = createAiService({ getProvider, checkCeiling, getNow: () => NOW });

        // Act + Assert
        await expect(service.runAgent(buildRequest())).rejects.toThrow(AiCeilingHitError);
        expect(checkCeiling).toHaveBeenCalledWith({ feature: 'whatsapp_assistant', now: NOW });
        expect(getProvider).not.toHaveBeenCalled();
    });

    it('should meter every step through the supplied recorder and ceiling check', async () => {
        // Arrange
        const recordUsage = vi.fn(async () => ({}) as never);
        const checkCeiling = vi.fn(async () => undefined);
        const provider = new StubProvider({ agentScript: SCRIPT });
        const service = createAiService({ getProvider: () => provider });

        // Act
        await service.runAgent(
            buildRequest({
                metering: {
                    stepFeature: 'whatsapp_assistant_step',
                    now: () => NOW,
                    recordUsage,
                    checkCeiling
                }
            })
        );

        // Assert
        expect(recordUsage).toHaveBeenCalledTimes(3);
        expect(checkCeiling).toHaveBeenCalledWith({
            feature: 'whatsapp_assistant_step',
            now: NOW
        });
    });

    it('should report ceiling_reached when the step ceiling stops the loop', async () => {
        // Arrange
        const hit = new AiCeilingHitError({
            feature: 'whatsapp_assistant_step',
            scope: 'feature',
            spentMicroUsd: 2,
            ceilingMicroUsd: 1
        });
        const checkCeiling = vi.fn().mockRejectedValue(hit);
        const provider = new StubProvider({ agentScript: SCRIPT });
        const service = createAiService({ getProvider: () => provider });

        // Act
        const result = await service.runAgent(
            buildRequest({
                metering: {
                    stepFeature: 'whatsapp_assistant_step',
                    now: () => NOW,
                    recordUsage: vi.fn(async () => ({}) as never),
                    checkCeiling
                }
            })
        );

        // Assert
        expect(result.blocked).toBe(false);
        if (result.blocked) return;
        expect(result.outcome).toBe('ceiling_reached');
    });

    it('should refuse to run without metering and never resolve or call a provider', async () => {
        // Arrange
        const provider = new StubProvider({ agentScript: SCRIPT });
        const spy = vi.spyOn(provider, 'runAgent');
        const getProvider = vi.fn(() => provider);
        const service = createAiService({ getProvider });
        const unmetered = buildRequest({ metering: undefined });

        // Act + Assert (a JS caller or a cast can bypass the type)
        await expect(
            service.runAgent(unmetered as unknown as Parameters<typeof service.runAgent>[0])
        ).rejects.toThrow(AiMeteringRequiredError);
        expect(getProvider).not.toHaveBeenCalled();
        expect(spy).not.toHaveBeenCalled();
    });

    it('should emit a kill_switch event when the feature is disabled', async () => {
        // Arrange
        mockResolveFeatureConfig.mockResolvedValue({ ...FEATURE_CONFIG, enabled: false });
        const recordEvent = vi.fn();
        const getProvider = vi.fn(() => new StubProvider({ agentScript: SCRIPT }));
        const service = createAiService({ getProvider, recordEvent });

        // Act
        await expect(service.runAgent(buildRequest())).rejects.toMatchObject({
            name: 'AiFeatureDisabledError'
        });

        // Assert
        expect(recordEvent).toHaveBeenCalledTimes(1);
        expect(recordEvent).toHaveBeenCalledWith({
            type: 'kill_switch',
            feature: 'whatsapp_assistant'
        });
        expect(getProvider).not.toHaveBeenCalled();
    });
});
