/**
 * Typed error classes for the AI routing engine (SPEC-173 §5.3, T-014).
 *
 * All engine-level failures are expressed through these classes so callers can
 * use `instanceof` guards and the TypeScript type system to discriminate error
 * kinds without inspecting untyped string messages.
 *
 * **Error hierarchy**:
 * ```
 * Error
 *   └── AiEngineError          (base, adds engineCode)
 *         ├── AiFeatureDisabledError   (kill-switch active, AC-9)
 *         ├── AiEngineExhaustedError   (all providers failed, AC-2)
 *         ├── AiCeilingHitError        (cost ceiling breached, AC-8, T-017)
 *         ├── AiNoEnabledProviderError (all providers kill-switched off, T-017)
 *         ├── AiModerationBlockedError (content moderation flag, T-020)
 *         └── AiProviderUnconfiguredError (no resolvable credential, SPEC-198)
 * ```
 *
 * `AiFeatureNotConfiguredError` (from the config resolver) is NOT re-exported
 * here — it is an infrastructure-level error thrown before the engine even
 * attempts routing and is already exported from `../config/index.js`.
 *
 * @module ai-core/engine/errors
 */

import type { AiFeature, AiProviderId, AiUsageStats } from '@repo/schemas';

// ---------------------------------------------------------------------------
// Base engine error
// ---------------------------------------------------------------------------

/**
 * Base class for all errors originating inside the AI routing engine.
 *
 * Every engine error carries a stable `engineCode` string that callers can
 * switch on without relying on the human-readable `message`.
 */
export class AiEngineError extends Error {
    /**
     * Stable machine-readable error code.
     * Values are defined by each subclass (e.g. `'FEATURE_DISABLED'`).
     */
    readonly engineCode: string;

    constructor(message: string, engineCode: string) {
        super(message);
        this.name = 'AiEngineError';
        this.engineCode = engineCode;
    }
}

// ---------------------------------------------------------------------------
// Kill-switch error (AC-9)
// ---------------------------------------------------------------------------

/**
 * Thrown when the engine is asked to route a call for a feature whose
 * kill-switch is active (`AiFeatureConfig.enabled === false`).
 *
 * The engine throws this immediately — NO provider is called and NO retry is
 * attempted. This implements AC-9: an admin-toggled kill-switch takes effect
 * for ALL users without a redeploy.
 *
 * @example
 * ```ts
 * try {
 *   await engine.generateText({ feature: 'chat', ... });
 * } catch (err) {
 *   if (err instanceof AiFeatureDisabledError) {
 *     return { error: `AI ${err.feature} is currently disabled.` };
 *   }
 * }
 * ```
 */
export class AiFeatureDisabledError extends AiEngineError {
    /** The feature that was disabled by the kill-switch. */
    readonly feature: AiFeature;

    constructor(feature: AiFeature) {
        super(
            `AI feature '${feature}' is currently disabled by an admin kill-switch (enabled: false). No providers were called.`,
            'FEATURE_DISABLED'
        );
        this.name = 'AiFeatureDisabledError';
        this.feature = feature;
    }
}

// ---------------------------------------------------------------------------
// All-providers-exhausted error (AC-2)
// ---------------------------------------------------------------------------

/**
 * Details of a single provider attempt that failed during routing.
 *
 * Aggregated into `AiEngineExhaustedError.attempts` so callers and logging
 * pipelines (T-016/T-018) have full visibility into what was tried.
 */
export interface ProviderAttempt {
    /** The provider that was attempted. */
    readonly providerId: AiProviderId;
    /** The final error from that provider (after all retries, if retryable). */
    readonly error: Error;
    /** Number of times this provider was called (1 = no retries attempted). */
    readonly callCount: number;
    /** Whether the error was classified as retryable. */
    readonly wasRetryable: boolean;
}

/**
 * Thrown when every provider in the routing chain (primary + entire fallback
 * chain) has been tried and all have failed (AC-2).
 *
 * The `attempts` array records exactly what was tried, how many times, and
 * what error each provider produced. The `lastError` shortcut is the error
 * from the final provider tried (most likely to be the most informative for
 * logging).
 *
 * @example
 * ```ts
 * try {
 *   await engine.generateText({ feature: 'text_improve', ... });
 * } catch (err) {
 *   if (err instanceof AiEngineExhaustedError) {
 *     logger.error('All AI providers failed', { attempts: err.attempts });
 *     return { error: 'AI service temporarily unavailable.' };
 *   }
 * }
 * ```
 */
export class AiEngineExhaustedError extends AiEngineError {
    /** The feature that triggered the routing attempt. */
    readonly feature: AiFeature;

    /**
     * The ordered list of provider attempts, one entry per provider tried.
     * Index 0 is the primary provider; subsequent indices are fallbacks.
     */
    readonly attempts: readonly ProviderAttempt[];

    /**
     * Shortcut to the last error in `attempts`.
     * Useful for log aggregation when you only want the final failure reason.
     */
    readonly lastError: Error;

    constructor(feature: AiFeature, attempts: readonly ProviderAttempt[]) {
        const providerIds = attempts.map((a) => a.providerId).join(' → ');
        super(
            `All AI providers exhausted for feature '${feature}'. Tried: ${providerIds}. ${attempts.length} attempt(s) failed.`,
            'ENGINE_EXHAUSTED'
        );
        this.name = 'AiEngineExhaustedError';
        this.feature = feature;
        this.attempts = attempts;
        // Safe: the engine only creates this error when at least one provider
        // was tried; `attempts` is always non-empty here.
        this.lastError = attempts[attempts.length - 1]?.error ?? new Error('unknown');
    }
}

// ---------------------------------------------------------------------------
// Cost-ceiling error (AC-8, T-017)
// ---------------------------------------------------------------------------

/**
 * Thrown when accumulated AI spend for the current calendar month has reached
 * or exceeded the configured ceiling (AC-8, SPEC-173 T-017).
 *
 * The engine propagates this error without retrying any provider — a ceiling
 * breach is a hard stop until the admin raises the limit or the month resets.
 *
 * `scope` distinguishes global breaches from per-feature breaches so callers
 * can produce accurate user-facing messages and metrics labels.
 *
 * @example
 * ```ts
 * try {
 *   await engine.generateText({ feature: 'chat', ... });
 * } catch (err) {
 *   if (err instanceof AiCeilingHitError) {
 *     logger.warn('AI cost ceiling hit', {
 *       scope: err.scope,
 *       feature: err.feature,
 *       spent: err.spentMicroUsd,
 *       ceiling: err.ceilingMicroUsd,
 *     });
 *     return { error: 'AI service temporarily suspended (cost limit reached).' };
 *   }
 * }
 * ```
 */
export class AiCeilingHitError extends AiEngineError {
    /**
     * Whether the ceiling that was breached is the global monthly ceiling or a
     * per-feature ceiling.
     */
    readonly scope: 'global' | 'feature';

    /**
     * The specific AI feature whose spend triggered a per-feature ceiling.
     * Only set when `scope === 'feature'`; `undefined` for global ceiling hits.
     */
    readonly feature: AiFeature | undefined;

    /** Accumulated spend for the current month in integer µUSD. */
    readonly spentMicroUsd: number;

    /** The configured ceiling value in integer µUSD. */
    readonly ceilingMicroUsd: number;

    constructor(input: {
        readonly scope: 'global' | 'feature';
        readonly feature?: AiFeature;
        readonly spentMicroUsd: number;
        readonly ceilingMicroUsd: number;
    }) {
        const { scope, feature, spentMicroUsd, ceilingMicroUsd } = input;
        const scopeLabel =
            scope === 'feature' && feature !== undefined ? `per-feature ('${feature}')` : 'global';
        super(
            `AI cost ceiling hit (${scopeLabel}): spent ${spentMicroUsd} µUSD >= ceiling ${ceilingMicroUsd} µUSD this calendar month.`,
            'CEILING_HIT'
        );
        this.name = 'AiCeilingHitError';
        this.scope = scope;
        this.feature = feature;
        this.spentMicroUsd = spentMicroUsd;
        this.ceilingMicroUsd = ceilingMicroUsd;
    }
}

// ---------------------------------------------------------------------------
// No-enabled-provider error (T-017)
// ---------------------------------------------------------------------------

/**
 * Thrown when every provider in a feature's routing chain (primary +
 * fallback) has been filtered out because their `config.providers[id].enabled`
 * is `false` (T-017 provider kill-switch, SPEC-173).
 *
 * This is distinct from `AiEngineExhaustedError` (which means providers were
 * tried but all failed at the network / API level). Here, no provider was
 * called at all — they were all administratively disabled.
 *
 * The condition is: a provider id exists in the providers config map AND its
 * `enabled` field is `false`. Provider ids that have NO entry in the map are
 * NOT skipped (preserving the original routing behaviour so existing tests
 * remain green).
 *
 * @example
 * ```ts
 * try {
 *   await engine.generateText({ feature: 'text_improve', ... });
 * } catch (err) {
 *   if (err instanceof AiNoEnabledProviderError) {
 *     return { error: `All AI providers for '${err.feature}' are currently disabled.` };
 *   }
 * }
 * ```
 */
export class AiNoEnabledProviderError extends AiEngineError {
    /** The feature for which no enabled provider could be found. */
    readonly feature: AiFeature;

    constructor(feature: AiFeature) {
        super(
            `No enabled AI provider available for feature '${feature}': every provider in the routing chain has been disabled via config.providers[id].enabled = false. Enable at least one provider to restore the feature.`,
            'NO_ENABLED_PROVIDER'
        );
        this.name = 'AiNoEnabledProviderError';
        this.feature = feature;
    }
}

// ---------------------------------------------------------------------------
// Metering-required error (HOS-2185)
// ---------------------------------------------------------------------------

/**
 * Thrown by `AiService.runAgent` when the request carries no `metering`
 * options. A tool-calling loop makes several billable model calls, so running
 * it without per-step usage recording and a cost ceiling would be fail-open;
 * the service refuses before any provider is resolved or called.
 *
 * @example
 * ```ts
 * try {
 *   await service.runAgent(request);
 * } catch (err) {
 *   if (err instanceof AiMeteringRequiredError) {
 *     // wire recordAiUsage + checkCostCeiling into request.metering
 *   }
 * }
 * ```
 */
export class AiMeteringRequiredError extends AiEngineError {
    /** The feature whose agent run was refused. */
    readonly feature: AiFeature;

    constructor(feature: AiFeature) {
        super(
            `Refusing to run the agent loop for feature '${feature}': 'metering' is required so every model step is recorded and cost-ceiling checked.`,
            'METERING_REQUIRED'
        );
        this.name = 'AiMeteringRequiredError';
        this.feature = feature;
    }
}

// ---------------------------------------------------------------------------
// Moderation-blocked error (T-020)
// ---------------------------------------------------------------------------

/**
 * Thrown when the content-moderation pass flags either the input or the output
 * of an AI capability call (SPEC-173 T-020).
 *
 * The engine blocks the request immediately — NO provider fallback is attempted
 * on a flagged output (the content was already generated; regenerating is not
 * a V1 strategy).
 *
 * `direction` identifies whether the violation was detected in the user-supplied
 * input (before any provider was called) or in the generated output (after the
 * provider responded). The flagged text itself is NOT carried in this error to
 * avoid sensitive content leaking into logs.
 *
 * @example
 * ```ts
 * try {
 *   await engine.generateText({ feature: 'chat', ... });
 * } catch (err) {
 *   if (err instanceof AiModerationBlockedError) {
 *     return {
 *       error: `Content policy violation (${err.direction}): ${err.feature}`,
 *     };
 *   }
 * }
 * ```
 */
/**
 * Spend of a generation the provider already served before its OUTPUT was
 * blocked by moderation (HOS-2658 AC-19). The provider charged for it, so a
 * caller that meters usage can still record it as an `error` row.
 */
export interface AiModerationBlockedSpend {
    /** Token usage the provider reported for the blocked generation. */
    readonly usage: AiUsageStats;
    /** The provider that served the blocked generation. */
    readonly provider: AiProviderId;
    /** The model that produced the blocked generation. */
    readonly model: string;
}

export class AiModerationBlockedError extends AiEngineError {
    /** The AI feature whose call was blocked by the moderation pass. */
    readonly feature: AiFeature;

    /**
     * Whether the violation was in the user-supplied input (`'input'`) or in
     * the model-generated output (`'output'`).
     */
    readonly direction: 'input' | 'output';

    /**
     * Per-category flags returned by the moderation provider.
     *
     * Keys are provider-defined category names (e.g. `'hate'`, `'violence'`).
     * `true` means the category was flagged. The flagged text itself is omitted
     * to prevent sensitive content from appearing in logs or error reporters.
     */
    readonly categories: Record<string, boolean>;

    /**
     * Spend of the blocked generation. Set only on an `'output'` block, where the
     * provider was already paid; an `'input'` block happens before any
     * generation call and never carries it.
     */
    readonly spend?: AiModerationBlockedSpend;

    constructor(input: {
        readonly feature: AiFeature;
        readonly direction: 'input' | 'output';
        readonly categories: Record<string, boolean>;
        readonly spend?: AiModerationBlockedSpend;
    }) {
        super(
            `AI call for feature '${input.feature}' blocked by content moderation (${input.direction}).`,
            'MODERATION_BLOCKED'
        );
        this.name = 'AiModerationBlockedError';
        this.feature = input.feature;
        this.direction = input.direction;
        this.categories = input.categories;
        if (input.direction === 'output' && input.spend) {
            this.spend = input.spend;
        }
    }
}

// ---------------------------------------------------------------------------
// Provider-unconfigured error (SPEC-198 — moderation fail-loud)
// ---------------------------------------------------------------------------

/**
 * Thrown when a provider factory (`getProvider`) is asked for a provider that
 * has NO resolvable credential configured (the credential is missing from the
 * vault, not merely failing transiently).
 *
 * This is distinct from a transient provider failure (timeout, rate-limit, 5xx):
 * those keep the existing fail-OPEN behaviour in the moderation pass, whereas a
 * missing credential is a hard server-misconfiguration that MUST fail CLOSED —
 * the moderation pass re-throws this error so the request is blocked rather than
 * passing unmoderated (SPEC-198).
 *
 * @example
 * ```ts
 * try {
 *   await engine.generateText({ feature: 'chat', ... });
 * } catch (err) {
 *   if (err instanceof AiProviderUnconfiguredError) {
 *     // 503 — moderation cannot run because no credential is configured.
 *     return { error: `AI provider '${err.providerId}' is not configured.` };
 *   }
 * }
 * ```
 */
export class AiProviderUnconfiguredError extends AiEngineError {
    /** The provider id that has no resolvable credential. */
    readonly providerId: string;

    /** @param input - `detail` replaces the message when the credential exists but is refused. */
    constructor(input: { readonly providerId: string; readonly detail?: string }) {
        super(
            input.detail ??
                `AI provider '${input.providerId}' is not configured (no resolvable credential). Store a key via the admin credentials API.`,
            'PROVIDER_UNCONFIGURED'
        );
        this.name = 'AiProviderUnconfiguredError';
        this.providerId = input.providerId;
    }
}
