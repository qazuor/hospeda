/**
 * AI execution engine module (SPEC-173 §5.3, T-014).
 *
 * Orchestrates kill-switch checks, provider dispatch, retries, fallback
 * routing, and event recording across all AI capabilities.
 *
 * ### Public API
 *
 * - **`createAiEngine()`** — factory that returns an {@link AiEngine} instance
 *   configured with an injected provider factory, optional event sink, and
 *   optional V2 provider-order strategy.
 * - **`AiEngine`** — interface exposing `generateText`, `streamText`,
 *   `generateObject`, `extractIntent`, `moderate`.
 * - **`AiFeatureDisabledError`** — thrown when a feature kill-switch is active.
 * - **`AiEngineExhaustedError`** — thrown when all providers in the chain fail.
 * - **`AiEngineError`** — base class for all engine errors.
 * - **`defaultProviderOrderStrategy`** — config-order strategy (V2 seam default).
 * - **`isRetryableError`** — error-classification helper (exported for tests).
 *
 * @module ai-core/engine
 */

export type {
    AiEngine,
    AiEngineEvent,
    AiEngineExhaustedEvent,
    AiEngineFallbackEvent,
    AiEngineKillSwitchEvent,
    AiEngineModerationBlockedEvent,
    AiEngineModerationErrorEvent,
    AiEngineSuccessEvent,
    CreateAiEngineInput,
    ProviderOrderStrategy,
    ProviderOrderStrategyInput
} from './engine.js';
export { createAiEngine, defaultProviderOrderStrategy } from './engine.js';
export type { AiModerationBlockedSpend, ProviderAttempt } from './errors.js';
export {
    AiCeilingHitError,
    AiEngineError,
    AiEngineExhaustedError,
    AiFeatureDisabledError,
    AiMeteringRequiredError,
    AiModerationBlockedError,
    AiNoEnabledProviderError,
    AiProviderUnconfiguredError
} from './errors.js';
export type { WithRetryInput } from './retry.js';
export {
    isRetryableError,
    MAX_ATTEMPTS_PER_PROVIDER,
    RETRY_BASE_DELAY_MS,
    sleep,
    withRetry
} from './retry.js';

// ---------------------------------------------------------------------------
// Default prompts (T-034)
// ---------------------------------------------------------------------------

export { DEFAULT_PROMPTS, DEFAULT_RULES } from './default-prompts.js';

// ---------------------------------------------------------------------------
// Prompt injection helper (T-034)
// ---------------------------------------------------------------------------

export type { InjectSystemPromptInput } from './prompt-injection.js';
export { injectSystemPrompt } from './prompt-injection.js';

// ---------------------------------------------------------------------------
// AiService (T-015) — public facade
// ---------------------------------------------------------------------------

export type {
    AiFeature,
    AiService,
    AiServiceRunAgentRequest,
    CreateAiServiceInput,
    EmbedInput,
    EmbedOutput,
    ExtractIntentCapabilityInput,
    GenerateObjectCapabilityInput,
    GenerateTextCapabilityInput,
    ModerateCapabilityInput,
    StreamTextCapabilityInput
} from './ai-service.js';
export { createAiService } from './ai-service.js';
