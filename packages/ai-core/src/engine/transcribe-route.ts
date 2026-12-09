/**
 * Routing for `AiService.transcribeAudio` (HOS-2923).
 *
 * Mirrors `run-agent-route.ts`: resolve the feature config, honour the feature
 * kill switch, check the cost ceiling, then take the first ENABLED provider of
 * the feature's chain with the configured model. The provider and model are
 * therefore pure `ai_settings` config: switching speech-to-text provider is a
 * config change plus, for a new vendor, one adapter.
 *
 * AC-4: this module MUST NOT import `@repo/db`, `ai`, or `@ai-sdk/*`.
 *
 * @module ai-core/engine/transcribe-route
 */

import type { AiProviderId } from '@repo/schemas';
import type {
    TranscribeAudioCapabilityInput,
    TranscribeAudioCapabilityOutput
} from '../capabilities/transcribe-audio.capability.js';
import { executeTranscribeAudio } from '../capabilities/transcribe-audio.capability.js';
import { isFeatureKillSwitched, resolveConfig, resolveFeatureConfig } from '../config/resolver.js';
import type { AiProvider } from '../providers/ai-provider.interface.js';
import type { AiEngineEvent, ProviderOrderStrategy } from './engine.js';
import { defaultProviderOrderStrategy } from './engine.js';
import {
    AiEngineExhaustedError,
    AiFeatureDisabledError,
    AiMeteringRequiredError,
    AiNoEnabledProviderError
} from './errors.js';

/** Input of {@link routeTranscribeAudio}. */
export interface RouteTranscribeAudioInput {
    /** The transcription request, metering included. */
    readonly request: TranscribeAudioCapabilityInput;
    /** Builds the provider instance for an id (credentials injected by the caller). */
    readonly getProvider: (providerId: AiProviderId) => AiProvider;
    /** Provider-order strategy; defaults to primary + fallback chain. */
    readonly selectProviderOrder?: ProviderOrderStrategy;
    /** Routing event sink (kill-switch activations). */
    readonly recordEvent?: (event: AiEngineEvent) => void;
}

/**
 * Routes one transcription to its configured provider and model.
 *
 * @param input - {@link RouteTranscribeAudioInput}
 * @returns The capability output.
 * @throws {AiMeteringRequiredError} If the request carries no metering.
 * @throws {AiFeatureDisabledError} If the feature kill switch is active.
 * @throws {AiCeilingHitError} If the cost ceiling is reached (from `checkCeiling`).
 * @throws {AiNoEnabledProviderError} If every provider of the chain is disabled.
 */
export async function routeTranscribeAudio(
    input: RouteTranscribeAudioInput
): Promise<TranscribeAudioCapabilityOutput> {
    const {
        request,
        getProvider,
        selectProviderOrder = defaultProviderOrderStrategy,
        recordEvent
    } = input;
    const { feature, metering } = request;

    if (metering === undefined) {
        throw new AiMeteringRequiredError(feature);
    }

    const featureConfig = await resolveFeatureConfig({ feature });
    if (isFeatureKillSwitched(featureConfig)) {
        recordEvent?.({ type: 'kill_switch', feature });
        throw new AiFeatureDisabledError(feature);
    }

    await metering.checkCeiling({ feature, now: metering.now() });

    const config = await resolveConfig();
    const providersConfig = config.providers as Record<
        string,
        { readonly enabled: boolean } | undefined
    >;
    const rawOrder = selectProviderOrder({ feature, featureConfig });
    const providerId = rawOrder.find((id) => providersConfig[id]?.enabled !== false);
    if (providerId === undefined) {
        throw rawOrder.length > 0
            ? new AiNoEnabledProviderError(feature)
            : new AiEngineExhaustedError(feature, []);
    }

    const model = request.model ?? featureConfig.model;
    return executeTranscribeAudio({
        provider: getProvider(providerId),
        request: model === undefined ? request : { ...request, model }
    });
}
