/**
 * AI Service Factory — runtime wiring for `apps/api` (SPEC-173 T-043).
 *
 * Produces a fully-configured {@link AiService} by:
 *
 * 1. **Decrypting real-provider keys** from `ai_provider_credentials` via
 *    `getDecryptedAiProviderCredential`.  A missing credential for a provider
 *    is a soft failure — that provider is simply unavailable (no error thrown
 *    during construction).
 * 2. **Building a sync `getProvider` factory** backed by a pre-decrypted
 *    `Map<AiProviderId, string>`.  The map is populated once per
 *    `createConfiguredAiService()` call.  A caller for an unconfigured real
 *    provider receives a thrown `Error`; `'stub'` always resolves to
 *    `new StubProvider()`.
 * 3. **Wiring `checkCeiling`** via `checkCostCeiling` (from `@repo/ai-core`)
 *    composed with the de-duplication alert hook from `createAiCostThresholdAlertHook`.
 * 4. **Wiring `getNow`** as `() => new Date()` — always fresh wall-clock time.
 * 5. **Wiring `recordEvent`** as a structured debug log entry (NOT usage-metering;
 *    per-call metering + Sentry are out of scope for T-043).
 *
 * ## No-cache decision (owner-approved 2026-06-05)
 *
 * `createConfiguredAiService()` ALWAYS constructs a fresh service on each call
 * (no module-level singleton, no cache).  Rationale: a fresh instance guarantees
 * the latest encrypted key from the vault is used immediately after a rotation,
 * with no stale-credential window.  A singleton + invalidation mechanism can be
 * added later if profiling demonstrates a measurable overhead (YAGNI).
 *
 * ## AC-4 compliance
 *
 * This file MUST NOT import `ai` or `@ai-sdk/*` directly.  All SDK surface is
 * accessed through the adapter classes re-exported from `@repo/ai-core`.
 *
 * @module services/ai-service.factory
 */

import type { AiService } from '@repo/ai-core';
import {
    AiFeatureNotConfiguredError,
    AiProviderUnconfiguredError,
    AiSettingsParseError,
    AnthropicAdapter,
    checkCostCeiling,
    createAiService,
    findUnconfiguredFeatures,
    getProviderOrder,
    OpenAiAdapter,
    resolveConfig,
    StubProvider
} from '@repo/ai-core';
import { ADMIN_PANEL_PATHS } from '@repo/config';
import { aiProviderCredentials, getDb } from '@repo/db';
import type { AiProviderId } from '@repo/schemas';
import { isNull } from 'drizzle-orm';
import { env } from '../utils/env.js';
import { apiLogger } from '../utils/logger.js';
import { createAiCostThresholdAlertHook } from './ai-cost-alert.service.js';
import { getDecryptedAiProviderCredential } from './ai-credential-vault.service.js';
import { createAiObservabilityRecordEvent } from './ai-observability.service.js';
import { assertAiProviderUrl, readAiProviderUrl } from './ai-provider-url.js';

/** Providers whose adapter always calls the vendor's own server. */
const BUILTIN_ADAPTER_IDS: ReadonlySet<string> = new Set(['openai', 'anthropic', 'stub']);

// ---------------------------------------------------------------------------
// Testable seam: provider factory from a pre-built key map
// ---------------------------------------------------------------------------

/**
 * Builds the sync `getProvider` factory from a pre-decrypted key map.
 *
 * Exported as a testable seam so the adapter-mapping logic can be unit-tested
 * without touching the vault or a real database.
 *
 * Decision (owner-approved 2026-06-05): `getProvider` is SYNC.  The factory
 * pre-decrypts all available keys into a `Map` during async construction; at
 * call time `getProvider` reads the map synchronously and instantiates the
 * appropriate adapter.
 *
 * **Extensible provider support**: any provider ID NOT in `BUILTIN_PROVIDERS`
 * is treated as an OpenAI-compatible endpoint. The credential's `metadata.baseURL`
 * is forwarded to `createOpenAI({ baseURL })`. If a custom provider has no
 * `baseURL` configured, a clear error is thrown.
 *
 * @param keyMap - Pre-populated map of provider IDs to plaintext API keys.
 * @param metadataMap - Map of provider IDs to their metadata (containing optional `baseURL`).
 * @param refusedIds - Providers whose stored address may not receive the key (HOS-4435).
 * @returns A sync provider factory matching `CreateAiEngineInput.getProvider`.
 */
export function buildGetProvider(
    keyMap: ReadonlyMap<AiProviderId, string>,
    metadataMap?: ReadonlyMap<AiProviderId, Record<string, unknown>>,
    refusedIds?: ReadonlySet<AiProviderId>
): (
    id: AiProviderId
) => InstanceType<typeof OpenAiAdapter | typeof AnthropicAdapter | typeof StubProvider> {
    return (id: AiProviderId) => {
        // 'stub' always resolves — useful for testing and feature-flag fallback.
        if (id === 'stub') {
            return new StubProvider();
        }

        // Built-in providers: use their dedicated adapters.
        if (id === 'openai') {
            const key = keyMap.get(id);
            if (key === undefined) {
                throw new AiProviderUnconfiguredError({ providerId: id });
            }
            return new OpenAiAdapter({ apiKey: key });
        }

        if (id === 'anthropic') {
            const key = keyMap.get(id);
            if (key === undefined) {
                throw new AiProviderUnconfiguredError({ providerId: id });
            }
            return new AnthropicAdapter({ apiKey: key });
        }

        if (refusedIds?.has(id)) {
            throw new AiProviderUnconfiguredError({
                providerId: id,
                detail: `AI provider '${id}' is unavailable: its stored address is not a public HTTPS address. Correct it, with the key, in the admin panel.`
            });
        }

        // Custom provider: use OpenAI-compatible adapter with baseURL from metadata.
        const key = keyMap.get(id);
        if (key === undefined) {
            throw new AiProviderUnconfiguredError({ providerId: id });
        }

        const metadata = metadataMap?.get(id);
        const baseURL = metadata?.baseURL;

        if (typeof baseURL !== 'string' || baseURL.length === 0) {
            throw new AiProviderUnconfiguredError({ providerId: id });
        }

        // createOpenAI from @ai-sdk/openai supports ANY OpenAI-compatible API
        // via the baseURL option (Ollama, LM Studio, Together, Groq, DeepSeek, etc.).
        return new OpenAiAdapter({ apiKey: key, baseURL });
    };
}

// ---------------------------------------------------------------------------
// Public factory
// ---------------------------------------------------------------------------

/**
 * Creates a fully-configured {@link AiService} wired with:
 *
 * - Real provider adapters backed by decrypted vault credentials.
 * - `checkCostCeiling` (cost-ceiling guard, AC-8) with the de-duplication
 *   alert hook from `createAiCostThresholdAlertHook`.
 * - `getNow: () => new Date()` for deterministic ceiling time injection.
 * - A debug-level structured `recordEvent` logger.
 *
 * Missing credentials for a specific provider are silently skipped during
 * construction — the provider becomes unavailable (calling it at request
 * time throws a descriptive error).  This avoids breaking the service
 * startup when, e.g., only one of two providers is configured.
 *
 * @returns A promise that resolves to the configured {@link AiService}.
 *
 * @example
 * ```ts
 * // In apps/api route handlers (T-043):
 * const aiService = await createConfiguredAiService();
 * const result = await aiService.generateText({ feature: 'text_improve', prompt: '...' });
 * ```
 */
async function loadProviderResolver() {
    // -----------------------------------------------------------------------
    // 1. Decrypt real-provider keys into a map.
    //    Failure to decrypt a single provider is non-fatal — that provider
    //    simply won't be available at call time.  NEVER log plaintext keys.
    // -----------------------------------------------------------------------
    const keyMap = new Map<AiProviderId, string>();
    const metadataMap = new Map<AiProviderId, Record<string, unknown>>();
    const refusedIds = new Set<AiProviderId>();

    // Load ALL active credentials (built-in + custom providers).
    const db = getDb();
    const allProviders = await db
        .select({
            providerId: aiProviderCredentials.providerId,
            metadata: aiProviderCredentials.metadata
        })
        .from(aiProviderCredentials)
        .where(isNull(aiProviderCredentials.deletedAt));

    for (const { providerId, metadata } of allProviders) {
        // The key of a custom provider travels to its stored address, so the address is
        // checked at every use: it may predate the rule, or resolve elsewhere by now.
        // The built-in adapters ignore it.
        const baseURL = readAiProviderUrl({ metadata });
        if (baseURL !== null && !BUILTIN_ADAPTER_IDS.has(providerId)) {
            try {
                await assertAiProviderUrl({ url: baseURL, nodeEnv: env.NODE_ENV });
            } catch {
                refusedIds.add(providerId);
                apiLogger.error(
                    { providerId },
                    'ai-service.factory: the stored provider address is not allowed (provider unavailable)'
                );
                continue;
            }
        }

        const result = await getDecryptedAiProviderCredential({ providerId });
        if (result.data === undefined) {
            apiLogger.debug(
                { providerId },
                'ai-service.factory: no active credential for provider (provider unavailable)'
            );
        } else {
            keyMap.set(providerId, result.data.plaintextKey);
            if (metadata && typeof metadata === 'object') {
                metadataMap.set(providerId, metadata as Record<string, unknown>);
            }
            apiLogger.debug({ providerId }, 'ai-service.factory: credential loaded for provider');
        }
    }

    return buildGetProvider(keyMap, metadataMap, refusedIds);
}

type EditorAiFeature = 'text_improve' | 'translate';

function canRunEditorFeature({
    feature,
    config,
    getProvider
}: {
    readonly feature: EditorAiFeature;
    readonly config: Awaited<ReturnType<typeof resolveConfig>>;
    readonly getProvider: ReturnType<typeof buildGetProvider>;
}): boolean {
    const featureConfig = config.features[feature];
    if (!featureConfig?.enabled) return false;
    const provider = getProviderOrder({ featureConfig }).providers.find(
        (id) => config.providers[id]?.enabled !== false
    );
    if (!provider) return false;
    try {
        getProvider(provider);
        if (config.moderation) getProvider(config.moderation.providerId);
        return true;
    } catch (error) {
        if (error instanceof AiProviderUnconfiguredError) return false;
        throw error;
    }
}

const EDITOR_AI_AVAILABILITY_TTL_MS = 60_000;

type EditorAiAvailability = Readonly<{ textImprove: boolean; translate: boolean }>;
let editorAiAvailabilityCache:
    | { readonly value: EditorAiAvailability; readonly expiresAt: number }
    | undefined;

/** Checks editor AI configuration without sending requests to providers. Caches only the flags. */
export async function readEditorAiAvailability(): Promise<EditorAiAvailability> {
    if (editorAiAvailabilityCache && Date.now() < editorAiAvailabilityCache.expiresAt) {
        return editorAiAvailabilityCache.value;
    }

    const value = await resolveEditorAiAvailability();
    editorAiAvailabilityCache = { value, expiresAt: Date.now() + EDITOR_AI_AVAILABILITY_TTL_MS };
    return value;
}

async function resolveEditorAiAvailability(): Promise<EditorAiAvailability> {
    try {
        const config = await resolveConfig();
        const getProvider = await loadProviderResolver();
        return {
            textImprove: canRunEditorFeature({ feature: 'text_improve', config, getProvider }),
            translate: canRunEditorFeature({ feature: 'translate', config, getProvider })
        };
    } catch (error) {
        if (error instanceof AiSettingsParseError) return { textImprove: false, translate: false };
        throw error;
    }
}

/** Creates the AI service with the current configuration and credentials. */
export async function createConfiguredAiService(input?: {
    readonly requireEditorFeature: EditorAiFeature;
}): Promise<AiService> {
    const getProvider = await loadProviderResolver();
    const alertHook = createAiCostThresholdAlertHook();

    // -----------------------------------------------------------------------
    // 3. Resolve the moderation provider from ai_settings (opt-in).
    //    When no admin has configured moderation (moderation field absent),
    //    moderationProviderId stays undefined and the engine skips all
    //    moderation passes. No default 'openai' — requires explicit config.
    // -----------------------------------------------------------------------
    const aiConfig = await resolveConfig().catch((error: unknown) => {
        if (input && error instanceof AiSettingsParseError) {
            throw new AiFeatureNotConfiguredError(input.requireEditorFeature);
        }
        throw error;
    });
    if (
        input &&
        !canRunEditorFeature({ feature: input.requireEditorFeature, config: aiConfig, getProvider })
    ) {
        throw new AiFeatureNotConfiguredError(input.requireEditorFeature);
    }
    const moderationProviderId = aiConfig.moderation?.providerId;

    // -----------------------------------------------------------------------
    // 3b. Alert on an incomplete feature configuration (HOS-1220).
    //
    //     `readAiSettings` no longer rejects a blob that is missing a feature
    //     key — failing the whole document over one unconfigured feature took
    //     every AI feature down, including the visitor-facing chat, when
    //     HOS-400 widened the enum. The per-feature fail-closed still stands:
    //     `resolveFeatureConfig` refuses the specific feature that has no
    //     entry.
    //
    //     Tolerating it silently is the other half of that bug, though. The
    //     original outage produced exactly ONE log line in 24 hours — the one
    //     the person reproducing it caused — so a whole deploy went by with
    //     the AI layer dead and nothing saying so. This is the line that says
    //     so, and it is deliberately `error`: an AI feature the platform
    //     cannot route is a defect an operator has to fix, not a notice.
    // -----------------------------------------------------------------------
    const unconfiguredFeatures = findUnconfiguredFeatures({ settings: aiConfig });
    if (unconfiguredFeatures.length > 0) {
        apiLogger.error(
            { unconfiguredFeatures },
            `ai-service.factory: ai_settings does not configure every AI feature — those features will be refused until an admin configures them at ${ADMIN_PANEL_PATHS.aiSettings.path()}`
        );
    }

    // -----------------------------------------------------------------------
    // 4. Assemble and return the configured service.
    // -----------------------------------------------------------------------
    return createAiService({
        getProvider,

        // T-035: fan-out to structured logging, Sentry breadcrumbs/captures,
        // and analytics events (Umami). The sink is fire-and-forget and never
        // throws into the engine.
        recordEvent: createAiObservabilityRecordEvent(),

        checkCeiling: ({ feature, now }) =>
            checkCostCeiling({ feature, now, onThresholdAlert: alertHook }),

        getNow: () => new Date(),

        defaultLocale: 'es',

        // Opt-in: undefined when no moderation provider is configured; the
        // engine skips moderation passes entirely in that case.
        moderationProviderId
    });
}
