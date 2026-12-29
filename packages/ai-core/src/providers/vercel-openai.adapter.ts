/**
 * Vercel AI SDK v6 adapter for OpenAI (SPEC-173 §5.2, T-013).
 *
 * `OpenAiAdapter` wraps the OpenAI provider exposed by `@ai-sdk/openai` behind
 * the platform-agnostic `AiProvider` interface. The engine and all capability
 * helpers depend ONLY on `AiProvider` — they never import this file directly
 * (R-4, AC-4).
 *
 * **Credential injection**: the API key is supplied at CONSTRUCTION time via
 * `{ apiKey }`. The adapter instance binds a single decrypted key for the
 * lifetime of the request; the engine constructs a fresh instance per-request
 * from the decrypted credential row. Methods are credential-free by design
 * (owner-approved pattern, §12 flag in interface file).
 *
 * **Moderation (Q4)**: OpenAI is the designated moderation provider for the
 * platform. `moderate()` calls the OpenAI Moderation REST endpoint directly
 * because `@ai-sdk/openai` v3 does not expose a moderation helper. The raw
 * OpenAI Moderation API response is mapped to `ModerateResponse`.
 *
 * **Embed (V2 stub)**: `embed()` throws `NotImplementedError`. It is declared
 * here for interface compliance but deferred to the vector-search child spec.
 *
 * @module ai-core/providers
 */

import { createOpenAI } from '@ai-sdk/openai';
import type {
    AiFeature,
    AiIntent,
    AiProviderId,
    ExtractIntentRequest,
    GenerateObjectRequest,
    GenerateObjectResponseMeta,
    GenerateTextRequest,
    GenerateTextResponse,
    ModerateRequest,
    ModerateResponse,
    StreamTextChunk,
    StreamTextFinalMeta,
    StreamTextRequest
} from '@repo/schemas';
import { AiIntentSchema } from '@repo/schemas';
import { generateObject, generateText, streamText, zodSchema } from 'ai';
import type { ZodType } from 'zod';
import { mapFinishReason, mapSdkUsage, resolveModel } from './adapter-mappers.js';
import type {
    AiProvider,
    EmbedInput,
    EmbedOutput,
    StreamTextResult
} from './ai-provider.interface.js';
import { NotImplementedError } from './ai-provider.interface.js';
import { transcribeWithOpenAiCompatible } from './openai-transcription.js';
import { runSdkAgent } from './run-sdk-agent.js';
import type { RunAgentRequest, RunAgentResponse } from './tool-calling.types.js';
import type { TranscribeAudioRequest, TranscribeAudioResponse } from './transcription.types.js';

// ---------------------------------------------------------------------------
// OpenAI Moderation REST response shape (minimal, internal)
// ---------------------------------------------------------------------------

/** Internal shape of a single OpenAI moderation result entry. */
interface OpenAiModerationResult {
    flagged: boolean;
    categories: Record<string, boolean>;
    category_scores: Record<string, number>;
}

/** Internal shape of the OpenAI Moderation API response body. */
interface OpenAiModerationResponse {
    results: OpenAiModerationResult[];
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Default model used when the request does not specify an override. */
const DEFAULT_MODEL = 'gpt-4o-mini' as const;

/** OpenAI Moderation API endpoint. */
const MODERATION_ENDPOINT = 'https://api.openai.com/v1/moderations' as const;

/**
 * Features whose `generateObject` output schema intentionally contains optional
 * fields (partial slot extraction). OpenAI structured-outputs *strict* mode
 * (the AI SDK default) requires every property to appear in the JSON-Schema
 * `required` array, so a Zod `.optional()`/`.default()` field is rejected at
 * call time with `"Invalid schema for response_format ... 'required' is required
 * ... Missing '<field>'"`.
 *
 * These features opt OUT of strict JSON schema (`strictJsonSchema: false`) so the
 * model may omit slots. Relaxing the provider-side contract has a cost: without
 * strict mode the model may rename keys, and a lenient downstream parse
 * silently drops the renamed ones.
 *
 * The list is EMPTY since HOS-2294: both former members (`accommodation_import`,
 * HOS-2250, and `search`, HOS-2294) now send a strict schema.
 *
 * Prefer strict mode for a new feature: send a schema whose every field is
 * required and nullable, and map `null` back to absent after the call. That is
 * what `accommodation_import` does since HOS-2250 (it left this list after the
 * model renamed `capacity`/`price`/`amenityNames`/`street` and imports lost
 * them; see `apps/api/src/routes/accommodation/protected/import-from-url.ai.ts`)
 * and `search` since HOS-2294 (see
 * `apps/api/src/routes/ai/protected/search-chat.model-output.ts`).
 *
 * This list is intentionally OpenAI-specific: the Anthropic adapter does not
 * suffer this constraint. If you add a NEW `generateObject` feature whose output
 * schema has optional/default fields AND may run against OpenAI (or an
 * OpenAI-compatible endpoint), add its feature key here — otherwise it will fail
 * at call time against real OpenAI.
 *
 * Exported (not re-exported from the package barrel) so the AI model sweep
 * (`scripts/ai-sweep`, HOS-2217) sends the same strict flag production sends.
 */
export const FEATURES_WITHOUT_STRICT_JSON_SCHEMA: ReadonlySet<AiFeature> = new Set<AiFeature>();

// ---------------------------------------------------------------------------
// Constructor input
// ---------------------------------------------------------------------------

/**
 * Constructor options for `OpenAiAdapter`.
 *
 * Only the API key is required. The adapter uses it to create a scoped
 * `OpenAIProvider` factory that is bound to this instance.
 */
export interface OpenAiAdapterOptions {
    /**
     * Decrypted OpenAI API key.
     * Injected at construction time; never read from `process.env` (AC-4).
     */
    readonly apiKey: string;
    /**
     * Optional base URL for OpenAI-compatible APIs (Ollama, LM Studio,
     * Together, Groq, DeepSeek, etc.). When provided, the adapter sends
     * requests to this URL instead of the default OpenAI endpoint.
     *
     * @example 'http://localhost:11434/v1'  // Ollama
     * @example 'https://api.groq.com/openai/v1'  // Groq
     */
    readonly baseURL?: string;
}

/**
 * `fetch` for an operator-supplied address: it carries the key, so a redirect fails
 * instead of taking the key to another server (HOS-4435).
 */
const fetchWithoutRedirects: typeof globalThis.fetch = (url, init) =>
    fetch(url, { ...init, redirect: 'error' });

// ---------------------------------------------------------------------------
// OpenAiAdapter
// ---------------------------------------------------------------------------

/**
 * Vercel AI SDK v6 adapter for OpenAI.
 *
 * Wraps `@ai-sdk/openai`'s `createOpenAI` factory behind the `AiProvider`
 * interface. All public methods are credential-free — the key is bound at
 * construction time.
 *
 * Default model: `gpt-4o-mini`. Callers may override per-request via
 * `input.model`.
 *
 * @example
 * ```ts
 * const adapter = new OpenAiAdapter({ apiKey: env.OPENAI_API_KEY });
 * const response = await adapter.generateText({
 *   feature: 'text_improve',
 *   locale: 'es',
 *   prompt: 'Mejorar: "texto muy malo"',
 * });
 * console.log(response.text);
 * ```
 *
 * @module ai-core/providers
 */
export class OpenAiAdapter implements AiProvider {
    // -------------------------------------------------------------------------
    // Identity
    // -------------------------------------------------------------------------

    /**
     * Stable provider identifier.
     * Always `'openai'` for this adapter.
     */
    readonly id: AiProviderId = 'openai';

    // -------------------------------------------------------------------------
    // Private state
    // -------------------------------------------------------------------------

    /** SDK provider factory scoped to the injected API key. */
    private readonly provider: ReturnType<typeof createOpenAI>;

    /** The raw API key, kept for the moderation fetch call. */
    private readonly apiKey: string;

    /**
     * `true` when the adapter was constructed with a custom `baseURL`.
     *
     * When `true`, calls route through `/v1/chat/completions` (local-compatible
     * providers like Ollama, LM Studio, Groq) via `this.provider.chat(model)`.
     * When `false`, the default `this.provider(model)` targets the Responses API
     * (`/v1/responses`), which is what real OpenAI expects.
     */
    private readonly hasCustomBaseUrl: boolean;

    /** Custom OpenAI-compatible API root, when one was given. */
    private readonly baseURL: string | undefined;

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------

    /**
     * Creates an `OpenAiAdapter` bound to the supplied API key.
     *
     * The key is injected once and used for the lifetime of this instance.
     * The engine constructs a fresh adapter per-request from the decrypted
     * credential row — never share instances across requests with different keys.
     *
     * @param options - Construction options containing the API key and optional baseURL.
     */
    constructor({ apiKey, baseURL }: OpenAiAdapterOptions) {
        this.apiKey = apiKey;
        this.hasCustomBaseUrl = baseURL !== undefined;
        this.baseURL = baseURL;
        this.provider = createOpenAI({
            apiKey,
            ...(baseURL === undefined ? {} : { baseURL, fetch: fetchWithoutRedirects })
        });
    }

    // -------------------------------------------------------------------------
    // Private helpers
    // -------------------------------------------------------------------------

    /**
     * Resolves the language model instance for a given model ID.
     *
     * When a custom `baseURL` was provided at construction time the provider is
     * a local OpenAI-compatible server (Ollama, LM Studio, etc.) that implements
     * `/v1/chat/completions` but NOT the Responses API (`/v1/responses`).
     * In that case we MUST use `this.provider.chat(model)` so requests are routed
     * to `/v1/chat/completions`. For real OpenAI (no baseURL) the default callable
     * `this.provider(model)` targets the Responses API, which is correct.
     *
     * @param modelId - Resolved model identifier string.
     * @returns SDK LanguageModel bound to the correct endpoint.
     */
    private resolveLanguageModel(modelId: string): ReturnType<ReturnType<typeof createOpenAI>> {
        // When a custom baseURL is set (local/compatible provider), force chat-completions
        // endpoint via provider.chat(). Real OpenAI uses provider(model) → Responses API.
        if (this.hasCustomBaseUrl) {
            return this.provider.chat(modelId);
        }
        return this.provider(modelId);
    }

    // -------------------------------------------------------------------------
    // generateText
    // -------------------------------------------------------------------------

    /**
     * Generates text using the OpenAI language model (buffered, non-streaming).
     *
     * Maps the platform-agnostic `GenerateTextRequest` to the SDK's
     * `generateText()` call, then maps the result back to `GenerateTextResponse`.
     *
     * @param input - Request envelope: `prompt` or `messages`, plus optional
     *   model/param overrides and the feature routing key.
     * @returns The generated text with usage stats, provider, model, and finish
     *   reason.
     */
    async generateText(input: GenerateTextRequest): Promise<GenerateTextResponse> {
        const model = resolveModel(input.model, DEFAULT_MODEL);
        const languageModel = this.resolveLanguageModel(model);

        const baseParams = {
            model: languageModel,
            // Forwarded to the SDK's native system-instructions channel instead
            // of a `role: 'system'` message — avoids the SDK's mid-array system
            // message security warning. `undefined` means "no system content".
            system: input.system,
            temperature: input.params?.temperature,
            maxOutputTokens: input.params?.maxTokens,
            topP: input.params?.topP,
            ...(input.params?.reasoningEffort
                ? { providerOptions: { openai: { reasoningEffort: input.params.reasoningEffort } } }
                : {}),
            // Disable SDK-level retries so the engine's withRetry is the sole
            // retry authority. Without this the SDK defaults to maxRetries:2 (3
            // attempts) stacked on top of the engine's MAX_ATTEMPTS_PER_PROVIDER=2,
            // yielding up to 6 provider calls per request.
            maxRetries: 0 as const
        };

        // Branch into two distinct SDK calls to avoid the spread-union type that
        // TypeScript infers from `{...prompt} | {...messages}` — the SDK's
        // generateText() overload does not accept a union, only a concrete shape.
        const sdkResult =
            input.prompt === undefined
                ? await generateText({ ...baseParams, messages: input.messages ?? [] })
                : await generateText({ ...baseParams, prompt: input.prompt });

        return {
            text: sdkResult.text,
            usage: mapSdkUsage(sdkResult.usage),
            provider: this.id,
            model,
            finishReason: mapFinishReason(sdkResult.finishReason)
        };
    }

    // -------------------------------------------------------------------------
    // streamText
    // -------------------------------------------------------------------------

    /**
     * Generates text as a stream of incremental delta chunks.
     *
     * The SDK's `streamText()` is called synchronously (it returns
     * `StreamTextResult` immediately, not a promise). The adapter bridges it to
     * the interface's `StreamTextResult` shape by:
     * - Wrapping `sdkResult.textStream` (AsyncIterableStream<string>) in an
     *   async generator that yields `StreamTextChunk` objects.
     * - Constructing `meta` as a `Promise<StreamTextFinalMeta>` that resolves
     *   from `sdkResult.usage` and `sdkResult.finishReason` (both PromiseLike).
     *
     * @param input - Same contract as `generateText`.
     * @returns `{ stream, meta }` where `stream` yields delta chunks and `meta`
     *   resolves after the stream is drained.
     */
    async streamText(input: StreamTextRequest): Promise<StreamTextResult> {
        const model = resolveModel(input.model, DEFAULT_MODEL);
        const languageModel = this.resolveLanguageModel(model);

        const baseParams = {
            model: languageModel,
            // See generateText's `system` comment — same native-channel rationale.
            system: input.system,
            temperature: input.params?.temperature,
            maxOutputTokens: input.params?.maxTokens,
            topP: input.params?.topP,
            ...(input.params?.reasoningEffort
                ? { providerOptions: { openai: { reasoningEffort: input.params.reasoningEffort } } }
                : {}),
            // Disable SDK-level retries — engine's withRetry is the sole authority.
            // See generateText for the full rationale (6-call stacking prevention).
            maxRetries: 0 as const
        };

        // streamText() returns synchronously (not a promise). Branch into two
        // distinct SDK calls to avoid the spread-union type issue (same as in
        // generateText — the SDK overload won't accept a union shape).
        const sdkResult =
            input.prompt === undefined
                ? streamText({ ...baseParams, messages: input.messages ?? [] })
                : streamText({ ...baseParams, prompt: input.prompt });

        // Wrap the SDK's AsyncIterableStream<string> in our chunk shape.
        const sdkTextStream = sdkResult.textStream;
        async function* makeStream(): AsyncGenerator<StreamTextChunk> {
            for await (const delta of sdkTextStream) {
                yield { delta };
            }
        }

        // meta resolves after both usage and finishReason are available.
        const capturedId = this.id;
        const meta = Promise.all([sdkResult.usage, sdkResult.finishReason]).then(
            ([usage, finishReason]): StreamTextFinalMeta => ({
                usage: mapSdkUsage(usage),
                provider: capturedId,
                model,
                finishReason: mapFinishReason(finishReason)
            })
        );

        return { stream: makeStream(), meta };
    }

    // -------------------------------------------------------------------------
    // generateObject
    // -------------------------------------------------------------------------

    /**
     * Generates a structured object conforming to a caller-supplied Zod schema.
     *
     * Uses the SDK's `generateObject()` with `schema` set to `zodSchema(outputSchema)`
     * so that the provider's structured-output mechanism (JSON mode / function
     * calling) is used natively.
     *
     * @param input - Request envelope with prompt, feature key, and optional
     *   model/param overrides.
     * @param outputSchema - Zod schema for the target type `T`.
     * @param options - Per-call override. `strictJsonSchema: false` runs this call
     *   without OpenAI strict structured outputs even when the feature is not in
     *   {@link FEATURES_WITHOUT_STRICT_JSON_SCHEMA}. Used by `extractIntent`, whose
     *   open-ended `AiIntentSchema` cannot be expressed in strict mode (HOS-2294).
     * @returns The generated typed `object` merged with usage metadata.
     */
    async generateObject<T>(
        input: GenerateObjectRequest,
        outputSchema: ZodType<T>,
        options?: { readonly strictJsonSchema?: boolean }
    ): Promise<{ object: T } & GenerateObjectResponseMeta> {
        const model = resolveModel(input.model, DEFAULT_MODEL);
        const languageModel = this.resolveLanguageModel(model);

        // Cast outputSchema to `any` before passing to zodSchema() to break
        // the cross-version Zod type-unification chain. The `ai` SDK's zodSchema()
        // expects its own bundled zod@4.4.x types; our caller passes zod@4.3.x
        // schemas (from @repo/schemas). TypeScript tries to unify the two
        // incompatible ZodType generics and recurses infinitely (TS2589/OOM).
        // The cast is safe: zodSchema() only reads the schema's _def at runtime,
        // and both zod versions produce structurally identical _def objects.
        // OpenAI structured-outputs strict mode (the AI SDK default) rejects any
        // output schema with optional/default properties. Features that extract
        // partial slots (see FEATURES_WITHOUT_STRICT_JSON_SCHEMA) opt out so the
        // model may omit fields; callers still safeParse the result downstream.
        const relaxStrictJsonSchema =
            FEATURES_WITHOUT_STRICT_JSON_SCHEMA.has(input.feature) ||
            options?.strictJsonSchema === false;

        const sdkResult = await generateObject({
            model: languageModel,
            // biome-ignore lint/suspicious/noExplicitAny: intentional cross-zod-version boundary cast
            schema: zodSchema(outputSchema as unknown as any),
            system: input.systemPrompt,
            prompt: input.prompt,
            temperature: input.params?.temperature,
            maxOutputTokens: input.params?.maxTokens,
            topP: input.params?.topP,
            // Disable SDK-level retries — engine's withRetry is the sole authority.
            // Without maxRetries:0 the SDK defaults to 2 retries (3 total attempts),
            // which stacks on top of the engine's MAX_ATTEMPTS_PER_PROVIDER=2 and
            // produces up to 6 provider calls per request.
            maxRetries: 0,
            ...(relaxStrictJsonSchema
                ? {
                      providerOptions: {
                          openai: {
                              strictJsonSchema: false,
                              ...(input.params?.reasoningEffort
                                  ? { reasoningEffort: input.params.reasoningEffort }
                                  : {})
                          }
                      }
                  }
                : input.params?.reasoningEffort
                  ? {
                        providerOptions: {
                            openai: { reasoningEffort: input.params.reasoningEffort }
                        }
                    }
                  : {})
        });

        // The SDK's generateObject().object can be undefined (e.g. when the
        // model returns no valid structured output). Throw rather than silently
        // propagate undefined as the typed T to callers.
        if (sdkResult.object === undefined) {
            throw new Error(
                `generateObject returned undefined object for model "${model}". The model may have failed to produce a valid structured output.`
            );
        }

        return {
            object: sdkResult.object as T,
            usage: mapSdkUsage(sdkResult.usage),
            provider: this.id,
            model,
            finishReason: mapFinishReason(sdkResult.finishReason)
        };
    }

    // -------------------------------------------------------------------------
    // extractIntent
    // -------------------------------------------------------------------------

    /**
     * Extracts a structured intent from a natural-language query using OpenAI.
     *
     * Delegates to `generateObject` with the platform's `AiIntentSchema` as the
     * output schema. The prompt instructs the model to produce the base intent
     * shape (kind, confidence, entities, rawQuery).
     *
     * Runs WITHOUT strict structured outputs (HOS-2294). `AiIntentSchema` has an
     * open `entities` record that serializes with `additionalProperties`,
     * `propertyNames` and `minLength`/`minimum`/`maximum`, which OpenAI strict
     * mode rejects with a 400. The `search` feature itself is strict now, so the
     * opt-out is an explicit per-call override instead of a feature-wide entry.
     * No production route calls `extractIntent` today (search-chat uses
     * `generateObject` with `SearchIntentModelOutputSchema`).
     *
     * @param input - Request containing the raw query and an optional locale hint.
     * @returns A validated `AiIntent` with kind, confidence, entities, and rawQuery.
     */
    async extractIntent(input: ExtractIntentRequest): Promise<AiIntent> {
        const localeHint =
            input.locale === undefined ? '' : ` The user query is in locale: ${input.locale}.`;

        const prompt = `Extract the intent from the following user query.${localeHint} Return a JSON object with: kind (string describing intent type), confidence (number 0-1), entities (object with extracted slots), rawQuery (the original query unchanged). Query: "${input.query}"`;

        // Cast AiIntentSchema to `ZodType<AiIntent>` to avoid TS2589 — the
        // deep-instantiation OOM caused by two incompatible Zod versions (4.3.x
        // from @repo/schemas vs 4.4.x bundled by the `ai` SDK) trying to unify
        // when TypeScript resolves the generic `T` from the schema argument.
        // The cast is safe: AiIntentSchema IS a ZodObject that produces AiIntent
        // at runtime; we're only suppressing the structural type check.
        const result = await this.generateObject(
            {
                feature: 'search',
                locale: input.locale ?? 'es',
                prompt
            },
            AiIntentSchema as unknown as ZodType<AiIntent>,
            { strictJsonSchema: false }
        );

        // result.object is non-undefined here: generateObject() throws if the
        // SDK returns undefined — see the guard inside generateObject().
        return result.object;
    }

    // -------------------------------------------------------------------------
    // moderate
    // -------------------------------------------------------------------------

    /**
     * Evaluates text for policy violations using the OpenAI Moderation API.
     *
     * The Vercel AI SDK v6 does not expose a moderation helper, so this method
     * calls the OpenAI Moderation REST endpoint directly using `fetch` with the
     * injected API key.
     *
     * The raw OpenAI response is mapped to the platform-agnostic
     * `ModerateResponse` shape: top-level `flagged`, per-category `categories`,
     * and per-category `scores`.
     *
     * @param input - Request containing the text to moderate and an optional
     *   locale hint (ignored by OpenAI — moderation is language-agnostic).
     * @returns The normalised moderation result.
     *
     * @throws {Error} If the OpenAI API returns a non-OK HTTP status.
     */
    async moderate(input: ModerateRequest): Promise<ModerateResponse> {
        const response = await fetch(MODERATION_ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${this.apiKey}`
            },
            body: JSON.stringify({ input: input.input })
        });

        if (!response.ok) {
            throw new Error(
                `OpenAI Moderation API error: ${response.status} ${response.statusText}`
            );
        }

        const data = (await response.json()) as OpenAiModerationResponse;
        const result = data.results[0];

        if (result === undefined) {
            // OpenAI always returns at least one result for a non-empty input;
            // guard against unexpected empty responses.
            return { flagged: false, categories: {} };
        }

        return {
            flagged: result.flagged,
            categories: result.categories,
            scores: result.category_scores
        };
    }

    // -------------------------------------------------------------------------
    // runAgent (HOS-2185 §6.2)
    // -------------------------------------------------------------------------

    /**
     * Runs a tool-calling loop with the OpenAI model via {@link runSdkAgent}.
     *
     * Same plumbing as `generateText`: the configured reasoning effort goes in
     * `providerOptions.openai`, and SDK retries stay off so the engine's retry
     * is the only one.
     *
     * @param input - System prompt, history, tools, step cap and routing fields.
     * @returns Final text, tool-call records, per-step and summed usage.
     */
    runAgent(input: RunAgentRequest): Promise<RunAgentResponse> {
        const model = resolveModel(input.model, DEFAULT_MODEL);
        const effort = input.params?.reasoningEffort;
        return runSdkAgent({
            request: input,
            languageModel: this.resolveLanguageModel(model),
            provider: this.id,
            model,
            extra: {
                maxRetries: 0,
                ...(effort ? { providerOptions: { openai: { reasoningEffort: effort } } } : {})
            }
        });
    }

    // -------------------------------------------------------------------------
    // transcribeAudio (HOS-2923)
    // -------------------------------------------------------------------------

    /**
     * Transcribes audio through the OpenAI-compatible `/audio/transcriptions`
     * endpoint of this adapter's provider (OpenAI, or the `baseURL` one).
     *
     * @param input - Audio bytes, media type, model and language.
     * @returns The transcript and the duration/usage the provider reports.
     */
    transcribeAudio(input: TranscribeAudioRequest): Promise<TranscribeAudioResponse> {
        return transcribeWithOpenAiCompatible({
            apiKey: this.apiKey,
            ...(this.baseURL === undefined ? {} : { baseURL: this.baseURL }),
            request: input
        });
    }

    // -------------------------------------------------------------------------
    // embed (V2 stub)
    // -------------------------------------------------------------------------

    /**
     * Not implemented in V1.
     *
     * `embed` is a V2 capability deferred to the vector-search child spec.
     * Throws `NotImplementedError` unconditionally.
     *
     * @param _input - Ignored.
     * @throws {NotImplementedError} Always.
     */
    embed(_input: EmbedInput): Promise<EmbedOutput> {
        return Promise.reject(new NotImplementedError('embed'));
    }
}
