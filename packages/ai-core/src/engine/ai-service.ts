/**
 * AiService — public facade for the @repo/ai-core package (SPEC-173 T-015).
 *
 * ## Responsibilities
 *
 * `AiService` is the stable, documented entry point that consuming apps (`apps/api`)
 * use to call AI capabilities. It adds value on top of the raw engine:
 *
 * 1. **Locale default** (§5.12, FR-13): every capability accepts `locale` as
 *    optional. When absent the service fills in `defaultLocale` (default: `'es'`,
 *    the Argentina market default).
 * 2. **Stable named surface**: callers never import `createAiEngine` directly —
 *    they import `createAiService` and use the typed `AiService` interface. The
 *    internal engine wiring is an implementation detail.
 * 3. **Capability composition**: each method delegates to its matching capability
 *    helper (`executeGenerateText`, `executeGenerateObject`, etc.) which perform
 *    locale-defaulting and then call the engine.
 *
 * ## What AiService does NOT do
 *
 * - Usage metering (T-016)
 * - Safety / guardrail hooks (T-018)
 * - DB or vault access — that wiring lives in `apps/api` (T-043)
 *
 * ## Relationship to AiEngine
 *
 * ```
 * AiService   ←  public API consumed by apps/api
 *     ↓ composes
 * capability helpers  ←  locale defaulting + request shaping
 *     ↓ delegates to
 * AiEngine    ←  routing, fallback, kill-switch, retry
 *     ↓ calls
 * AiProvider adapters  ←  OpenAI / Anthropic / Stub
 * ```
 *
 * ## §12 Design flag
 *
 * **streamText (owner decision 2026-06-05)**: `AiService` now exposes `streamText`
 * as a first-class method. The earlier note stating it was excluded from V1 is
 * superseded by this decision. T-029 (SSE route) consumes `service.streamText`
 * rather than calling `service.engine.streamText` directly. The facade applies
 * locale defaulting identically to `generateText`. Input and output moderation are
 * wired inside `engine.streamText` (same policy as T-020 for buffered calls).
 *
 * **embed (V2 stub)**: `AiService.embed` is exposed so callers already have a
 * stable import path. V1 providers throw `NotImplementedError`. The vector-search
 * child spec will replace the stub with a real implementation.
 *
 * AC-4: this file MUST NOT import `@repo/db`, `ai`, or `@ai-sdk/*`.
 *
 * @module ai-core/engine/ai-service
 */

import type {
    AiFeature,
    AiIntent,
    AiProviderId,
    GenerateObjectResponseMeta,
    GenerateTextResponse,
    LanguageEnum,
    ModerateResponse
} from '@repo/schemas';
import type { ZodType } from 'zod';
import type { EmbedInput, EmbedOutput } from '../capabilities/embed.capability.js';
import { executeEmbed } from '../capabilities/embed.capability.js';
import type { ExtractIntentCapabilityInput } from '../capabilities/extract-intent.capability.js';
import { executeExtractIntent } from '../capabilities/extract-intent.capability.js';
import type { GenerateObjectCapabilityInput } from '../capabilities/generate-object.capability.js';
import { executeGenerateObject } from '../capabilities/generate-object.capability.js';
import type { GenerateTextCapabilityInput } from '../capabilities/generate-text.capability.js';
import { executeGenerateText } from '../capabilities/generate-text.capability.js';
import type { ModerateCapabilityInput } from '../capabilities/moderate.capability.js';
import { executeModerate } from '../capabilities/moderate.capability.js';
import type {
    RunAgentCapabilityInput,
    RunAgentCapabilityOutput,
    RunAgentMeteringOptions
} from '../capabilities/run-agent.capability.js';
import type { StreamTextCapabilityInput } from '../capabilities/stream-text.capability.js';
import { executeStreamText } from '../capabilities/stream-text.capability.js';
import type { StreamTextResult } from '../providers/ai-provider.interface.js';
import type { AiEngine, AiEngineEvent, CreateAiEngineInput } from './engine.js';
import { createAiEngine } from './engine.js';
import { routeRunAgent } from './run-agent-route.js';

// ---------------------------------------------------------------------------
// Factory input
// ---------------------------------------------------------------------------

/**
 * Input for {@link createAiService}.
 */
export interface CreateAiServiceInput {
    /**
     * Factory function that returns a pre-constructed `AiProvider` for the
     * given `AiProviderId`.
     *
     * Forwarded directly to `createAiEngine`. The factory is called at
     * request routing time; `apps/api` (T-043) constructs concrete adapters
     * with decrypted API keys from the vault and passes them here. The service
     * itself never imports `@repo/db`, never reads env vars, and never touches
     * API keys.
     *
     * @param providerId - Which provider to return.
     * @returns A ready-to-call `AiProvider` instance.
     */
    readonly getProvider: (
        providerId: AiProviderId
    ) => import('../providers/ai-provider.interface.js').AiProvider;

    /**
     * Optional event sink for routing decisions (fallbacks, exhaustion,
     * kill-switch activations, success).
     *
     * Forwarded to `createAiEngine`. See `CreateAiEngineInput.recordEvent` for
     * the full contract.
     */
    readonly recordEvent?: (event: AiEngineEvent) => void;

    /**
     * Default locale applied to all capability calls when the caller omits
     * the `locale` field.
     *
     * Defaults to `'es'` (Argentina market default, §5.12 FR-13).
     * Must be one of `'es'`, `'en'`, or `'pt'` (`LanguageEnumSchema` values).
     */
    readonly defaultLocale?: LanguageEnum;

    /**
     * Optional provider-order strategy override (V2 seam).
     *
     * Forwarded to `createAiEngine`. Defaults to the config-order strategy.
     */
    readonly selectProviderOrder?: CreateAiEngineInput['selectProviderOrder'];

    /**
     * Optional explicit provider ID for moderation calls.
     *
     * Forwarded to `createAiEngine`. Defaults to `'openai'`.
     */
    readonly moderationProviderId?: AiProviderId;

    /**
     * Optional cost-ceiling check hook, wired by `apps/api` (T-043).
     *
     * Forwarded directly to `createAiEngine`. When provided, the engine awaits
     * this hook BEFORE invoking any provider on each capability call. If the hook
     * throws (typically `AiCeilingHitError`) the error propagates to the caller
     * without retrying or falling back.
     *
     * When absent (the default for all existing tests), the ceiling check is
     * simply skipped — no existing tests are affected.
     *
     * See `CreateAiEngineInput.checkCeiling` for the full contract.
     *
     * Decision (owner-approved 2026-06-05): forwarded here so `apps/api` can wire
     * `checkCostCeiling` (from `@repo/ai-core`) + `createAiCostThresholdAlertHook`
     * (from `apps/api`) into a single configured service at startup.
     */
    readonly checkCeiling?: CreateAiEngineInput['checkCeiling'];

    /**
     * Optional clock factory, wired by `apps/api` (T-043).
     *
     * Forwarded directly to `createAiEngine`. Paired with `checkCeiling` — the
     * engine calls `getNow()` once per capability call to supply the current
     * instant to `checkCeiling`. When either field is absent the ceiling check
     * is skipped for that call.
     *
     * See `CreateAiEngineInput.getNow` for the full contract.
     *
     * Decision (owner-approved 2026-06-05): wired alongside `checkCeiling` so
     * `apps/api` owns the `() => new Date()` clock and the engine stays
     * deterministic / testable without a global clock.
     */
    readonly getNow?: CreateAiEngineInput['getNow'];
}

// ---------------------------------------------------------------------------
// Public service interface
// ---------------------------------------------------------------------------

/**
 * Request accepted by {@link AiService.runAgent}: the capability input with an
 * optional `locale` and a REQUIRED `metering` (an unmetered tool loop has no
 * per-step usage recording and no cost ceiling, so it is refused).
 */
export type AiServiceRunAgentRequest = Omit<RunAgentCapabilityInput, 'locale' | 'metering'> & {
    /** Defaults to the service `defaultLocale` when omitted. */
    readonly locale?: LanguageEnum;
    /** Per-step usage recording and ceiling enforcement; required. */
    readonly metering: RunAgentMeteringOptions;
};

/**
 * The public AI capabilities facade for the Hospeda platform.
 *
 * Exposes locale-aware wrappers around `AiEngine` capabilities. All `locale`
 * fields are optional; when omitted the service fills in `defaultLocale`
 * (default `'es'`).
 *
 * **Do not** use the underlying engine directly from `apps/api` — always go
 * through this interface.
 *
 * Instances are created via {@link createAiService}.
 */
export interface AiService {
    /**
     * The underlying engine instance.
     *
     * Exposed for T-043 (wiring) and T-024 (SSE streaming) which need to call
     * `engine.streamText` directly at the route layer. External callers should
     * prefer the named capability methods above this.
     */
    readonly engine: AiEngine;

    /**
     * Generates text from a prompt or message history (buffered).
     *
     * `locale` defaults to `defaultLocale` (default `'es'`) when omitted.
     *
     * @param request - Generate-text request; `locale` is optional.
     * @returns The generated text plus usage metadata.
     * @throws {AiFeatureDisabledError} If the feature kill-switch is active.
     * @throws {AiFeatureNotConfiguredError} If the feature has no config entry.
     * @throws {AiEngineExhaustedError} If all providers fail.
     */
    generateText(request: GenerateTextCapabilityInput): Promise<GenerateTextResponse>;

    /**
     * Generates text as a stream of incremental delta chunks (T-024).
     *
     * Returns a `StreamTextResult` containing:
     * - `stream`: an `AsyncIterable<StreamTextChunk>` of delta tokens. Input is
     *   moderated before the stream opens; output is moderated at drain. If the
     *   output is flagged, the async generator throws `AiModerationBlockedError`
     *   after the last token. The SSE consumer (T-029) must catch this and emit
     *   an error event so the client can discard the shown content.
     * - `meta`: a `Promise<StreamTextFinalMeta>` that resolves after the stream
     *   is fully consumed. Callers MUST drain `stream` before `meta` resolves.
     *
     * `locale` defaults to `defaultLocale` (default `'es'`) when omitted.
     *
     * Owner decision (2026-06-05): `streamText` is now exposed on `AiService`.
     * T-029 consumes `service.streamText`, not `service.engine.streamText`.
     *
     * @param request - Stream-text request; `locale` is optional.
     * @returns A `StreamTextResult` with `{ stream, meta }`.
     * @throws {AiFeatureDisabledError} If the feature kill-switch is active.
     * @throws {AiFeatureNotConfiguredError} If the feature has no config entry.
     * @throws {AiEngineExhaustedError} If all providers fail.
     * @throws {AiModerationBlockedError} If the input is flagged before the stream
     *   opens, or thrown from within `stream` if the output is flagged after drain.
     */
    streamText(request: StreamTextCapabilityInput): Promise<StreamTextResult>;

    /**
     * Generates a structured object conforming to a caller-supplied Zod schema.
     *
     * `locale` defaults to `defaultLocale` (default `'es'`) when omitted.
     *
     * @param request - Generate-object request; `locale` is optional.
     * @param outputSchema - Zod schema for the structured output type `T`.
     * @returns The generated typed object merged with usage metadata.
     * @throws {AiFeatureDisabledError} If the feature kill-switch is active.
     * @throws {AiFeatureNotConfiguredError} If the feature has no config entry.
     * @throws {AiEngineExhaustedError} If all providers fail.
     */
    generateObject<T>(
        request: GenerateObjectCapabilityInput,
        outputSchema: ZodType<T>
    ): Promise<{ object: T } & GenerateObjectResponseMeta>;

    /**
     * Extracts a structured intent from a natural-language query.
     *
     * `locale` defaults to `defaultLocale` (default `'es'`) when omitted.
     * The `feature` field is required and determines the engine routing chain
     * (e.g. `'search'` or `'chat'`).
     *
     * @param request - ExtractIntent request with required `feature`; `locale` optional.
     * @returns The extracted intent envelope.
     * @throws {AiFeatureDisabledError} If the feature kill-switch is active.
     * @throws {AiFeatureNotConfiguredError} If the feature has no config entry.
     * @throws {AiEngineExhaustedError} If all providers fail.
     */
    extractIntent(request: ExtractIntentCapabilityInput): Promise<AiIntent>;

    /**
     * Evaluates text for content policy violations.
     *
     * `locale` defaults to `defaultLocale` (default `'es'`) when omitted.
     * Moderation bypasses feature-config routing — it goes directly to the
     * configured moderation provider (default `'openai'`).
     *
     * @param request - Moderate request; `locale` is optional.
     * @returns The moderation result.
     * @throws If the moderation provider call fails.
     */
    moderate(request: ModerateCapabilityInput): Promise<ModerateResponse>;

    /**
     * Runs a tool-calling agent loop for one inbound user message (HOS-2185).
     *
     * Resolves the provider and model for `request.feature` from the feature
     * config, honouring the feature and provider kill-switches. The latest user
     * message goes through the prompt-injection guard first; on a hit the result
     * is `{ blocked: true }` and no provider is called. `request.metering`
     * (`recordAiUsage` + `checkCostCeiling`) is REQUIRED: usage is recorded and
     * cost ceilings enforced on every model step, and a ceiling stop yields
     * `outcome: 'ceiling_reached'`. A request without it is refused before any
     * provider is resolved (fail-closed).
     *
     * Unlike the buffered capabilities there is no retry and no provider
     * fallback: the loop runs caller tools and records usage per step, so a
     * rerun would repeat side effects and double-count spend.
     *
     * `locale` defaults to `defaultLocale` (default `'es'`) when omitted.
     *
     * @param request - Run-agent request; `locale` is optional.
     * @returns The completed run, or a blocked outcome.
     * @throws {AiMeteringRequiredError} If `request.metering` is missing at runtime.
     * @throws {AiFeatureDisabledError} If the feature kill-switch is active.
     * @throws {AiFeatureNotConfiguredError} If the feature has no config entry.
     * @throws {AiNoEnabledProviderError} If every provider in the chain is disabled.
     * @throws {NotImplementedError} If the selected provider has no `runAgent`.
     */
    runAgent(request: AiServiceRunAgentRequest): Promise<RunAgentCapabilityOutput>;

    /**
     * Converts text to a dense vector embedding.
     *
     * **V2 STUB** — always throws `NotImplementedError` in V1. Exposed so
     * consumers already have a stable import path today. The vector-search child
     * spec will replace this with a real implementation.
     *
     * @param request - Embed request.
     * @throws {NotImplementedError} Always in V1.
     */
    embed(request: EmbedInput): Promise<EmbedOutput>;
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Creates a new `AiService` instance.
 *
 * Internally constructs an `AiEngine` via `createAiEngine` and wraps each
 * capability method with locale-defaulting logic.
 *
 * @param input - {@link CreateAiServiceInput}
 * @returns An {@link AiService} implementation.
 *
 * @example
 * ```ts
 * // In apps/api (T-043):
 * const service = createAiService({
 *   getProvider: (id) => {
 *     const key = vault.getDecryptedKey(id);
 *     return id === 'openai'
 *       ? new OpenAiAdapter({ apiKey: key })
 *       : new AnthropicAdapter({ apiKey: key });
 *   },
 *   recordEvent: (event) => usageQueue.push(event),
 *   defaultLocale: 'es',
 * });
 *
 * const result = await service.generateText({
 *   feature: 'text_improve',
 *   prompt: 'Fix grammar',
 *   // locale omitted → filled with 'es'
 * });
 *
 * // In tests:
 * const service = createAiService({
 *   getProvider: () => new StubProvider(),
 * });
 * ```
 */
export function createAiService(input: CreateAiServiceInput): AiService {
    const {
        getProvider,
        recordEvent,
        defaultLocale = 'es',
        selectProviderOrder,
        moderationProviderId,
        checkCeiling,
        getNow
    } = input;

    const engine: AiEngine = createAiEngine({
        getProvider,
        recordEvent,
        selectProviderOrder,
        moderationProviderId,
        checkCeiling,
        getNow
    });

    return {
        // Expose the underlying engine for T-043/T-024 direct access.
        engine,

        // -----------------------------------------------------------------------
        // generateText
        // -----------------------------------------------------------------------

        generateText(request: GenerateTextCapabilityInput): Promise<GenerateTextResponse> {
            return executeGenerateText({ request, defaultLocale, engine });
        },

        // -----------------------------------------------------------------------
        // streamText (T-024)
        // -----------------------------------------------------------------------

        streamText(request: StreamTextCapabilityInput): Promise<StreamTextResult> {
            return executeStreamText({ request, defaultLocale, engine });
        },

        // -----------------------------------------------------------------------
        // generateObject
        // -----------------------------------------------------------------------

        generateObject<T>(
            request: GenerateObjectCapabilityInput,
            outputSchema: ZodType<T>
        ): Promise<{ object: T } & GenerateObjectResponseMeta> {
            return executeGenerateObject({ request, outputSchema, defaultLocale, engine });
        },

        // -----------------------------------------------------------------------
        // extractIntent
        // -----------------------------------------------------------------------

        extractIntent(request: ExtractIntentCapabilityInput): Promise<AiIntent> {
            return executeExtractIntent({ request, defaultLocale, engine });
        },

        // -----------------------------------------------------------------------
        // moderate
        // -----------------------------------------------------------------------

        moderate(request: ModerateCapabilityInput): Promise<ModerateResponse> {
            return executeModerate({ request, defaultLocale, engine });
        },

        // -----------------------------------------------------------------------
        // runAgent (HOS-2185 T-007)
        // -----------------------------------------------------------------------

        runAgent(request: AiServiceRunAgentRequest): Promise<RunAgentCapabilityOutput> {
            return routeRunAgent({
                request: { ...request, locale: request.locale ?? defaultLocale },
                getProvider,
                selectProviderOrder,
                checkCeiling,
                getNow,
                recordEvent
            });
        },

        // -----------------------------------------------------------------------
        // embed (V2 stub)
        // -----------------------------------------------------------------------

        embed(request: EmbedInput): Promise<EmbedOutput> {
            // V1: pass the moderation/primary provider as the embed provider.
            // All V1 adapters throw NotImplementedError from their embed method.
            const provider = getProvider(moderationProviderId ?? 'openai') as {
                readonly id: AiProviderId;
                embed(r: EmbedInput): Promise<EmbedOutput>;
            };
            return executeEmbed({ request, provider });
        }
    };
}

// ---------------------------------------------------------------------------
// Re-export capability input types for callers' convenience
// ---------------------------------------------------------------------------

/**
 * The routing feature identifier (re-exported so callers that import from
 * `AiService` don't need a separate `@repo/schemas` import for routing).
 */
export type {
    AiFeature,
    EmbedInput,
    EmbedOutput,
    ExtractIntentCapabilityInput,
    GenerateObjectCapabilityInput,
    GenerateTextCapabilityInput,
    ModerateCapabilityInput,
    RunAgentCapabilityInput,
    RunAgentCapabilityOutput,
    StreamTextCapabilityInput
};
