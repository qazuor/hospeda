/**
 * Provider routing for the agent loop (HOS-2185 T-007).
 *
 * `AiService.runAgent` cannot reuse the engine's retry-and-fallback loop: a
 * tool-calling run executes caller tools and records usage per step, so
 * retrying it on another provider would repeat side effects and double-count
 * spend. This module resolves the feature config, applies the same
 * kill-switches as the other capabilities and picks the single provider that
 * serves the run: the first one in the configured order that is not disabled.
 *
 * AC-4: this file MUST NOT import `@repo/db`, `ai`, or `@ai-sdk/*`.
 *
 * @module ai-core/engine/run-agent-route
 */

import type { AiFeature, AiProviderId } from '@repo/schemas';
import type {
    RunAgentCapabilityInput,
    RunAgentCapabilityOutput
} from '../capabilities/run-agent.capability.js';
import { executeRunAgent } from '../capabilities/run-agent.capability.js';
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

/** Input object for {@link routeRunAgent}. */
export interface RouteRunAgentInput {
    /** The capability request; `locale` must already be defaulted by the caller. */
    readonly request: RunAgentCapabilityInput;
    /** Returns the provider instance for an id (same factory the engine uses). */
    readonly getProvider: (providerId: AiProviderId) => AiProvider;
    /** Provider-order strategy; defaults to the config order. */
    readonly selectProviderOrder?: ProviderOrderStrategy;
    /** Optional pre-loop ceiling check, run under the request feature. */
    readonly checkCeiling?: (input: {
        readonly feature: AiFeature;
        readonly now: Date;
    }) => Promise<void>;
    /** Clock for `checkCeiling`; the check is skipped when either is absent. */
    readonly getNow?: () => Date;
    /** Engine event sink; receives `kill_switch` exactly as the engine emits it. */
    readonly recordEvent?: (event: AiEngineEvent) => void;
}

/**
 * Resolves the provider and model for the request's feature and runs the agent.
 *
 * The configured model is used when the request sets none. There is no retry
 * and no provider fallback once the loop starts (see module docs).
 *
 * @param input - {@link RouteRunAgentInput}
 * @returns The capability outcome (completed, ceiling reached, or blocked).
 * @throws {AiMeteringRequiredError} If `request.metering` is missing (fail-closed).
 * @throws {AiFeatureNotConfiguredError} If the feature has no config entry.
 * @throws {AiFeatureDisabledError} If the feature kill-switch is active.
 * @throws {AiCeilingHitError} If the pre-loop ceiling check fails.
 * @throws {AiNoEnabledProviderError} If every provider in the chain is disabled.
 * @throws {NotImplementedError} If the selected provider has no `runAgent`.
 */
export async function routeRunAgent(input: RouteRunAgentInput): Promise<RunAgentCapabilityOutput> {
    const {
        request,
        getProvider,
        selectProviderOrder = defaultProviderOrderStrategy,
        checkCeiling,
        getNow,
        recordEvent
    } = input;
    const { feature } = request;

    // Fail closed: an unmetered loop has no per-step usage and no cost ceiling.
    if (request.metering === undefined) {
        throw new AiMeteringRequiredError(feature);
    }

    const featureConfig = await resolveFeatureConfig({ feature });
    if (isFeatureKillSwitched(featureConfig)) {
        recordEvent?.({ type: 'kill_switch', feature });
        throw new AiFeatureDisabledError(feature);
    }

    if (checkCeiling !== undefined && getNow !== undefined) {
        await checkCeiling({ feature, now: getNow() });
    }

    const config = await resolveConfig();
    const providersConfig = config.providers as Record<
        string,
        { readonly enabled: boolean } | undefined
    >;
    const rawOrder = selectProviderOrder({ feature, featureConfig });
    const order = rawOrder.filter((id) => providersConfig[id]?.enabled !== false);
    const providerId = order[0];
    if (providerId === undefined) {
        throw rawOrder.length > 0
            ? new AiNoEnabledProviderError(feature)
            : new AiEngineExhaustedError(feature, []);
    }

    const model = request.model ?? featureConfig.model;
    return executeRunAgent({
        provider: getProvider(providerId),
        request: model === undefined ? request : { ...request, model }
    });
}
