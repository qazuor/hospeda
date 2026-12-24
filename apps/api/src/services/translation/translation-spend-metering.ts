/**
 * Metering of the staff-side translation paths (HOS-3213).
 *
 * The admin "Traducir ahora" route (`POST /api/v1/admin/ai/translate`) and the
 * admin batch (`POST /api/v1/admin/ai/translate/batch`) call `translateEntity`
 * directly. Unlike the owner paths (`runMeteredTranslation`, the protected
 * route) they never wrote an `ai_usage` row, so real provider spend was
 * invisible to the usage reports and to the daily cap that reads them.
 *
 * {@link meterTranslationSpend} is the one place those paths turn a
 * `TranslateEntityResult` into a row. It writes one row per `translateEntity`
 * request (the billing unit of this feature, see `routes/ai/protected/translate`),
 * summing every provider call of that request.
 *
 * Staff work is not owner quota: the row carries `countsTowardQuota: false`
 * (spec HOS-2658 AC-31, "no quota is consumed") but still counts for cost.
 *
 * @module services/translation/translation-spend-metering
 */

import { meterAiUsage } from '../../utils/ai-usage-metering.js';
import type { TranslateEntityResult } from '../ai-translate.service.js';

/** Input of {@link meterTranslationSpend}. */
export interface MeterTranslationSpendInput {
    /**
     * User the spend is attributed to (the acting staff member), or `null` for
     * system-initiated work with no acting user (auto-translation on save).
     */
    readonly userId: string | null;
    /** What `translateEntity` returned for this request. */
    readonly result: Pick<
        TranslateEntityResult,
        'translations' | 'promptTokens' | 'completionTokens' | 'provider' | 'model' | 'failedSpend'
    >;
    /** `Date.now()` taken before the request started, for the latency field. */
    readonly startedAtMs: number;
    /**
     * Force `error` (e.g. persistence threw after the provider answered).
     * Without it the status is `success` when at least one pair was delivered
     * and `error` otherwise.
     */
    readonly persistenceFailed?: boolean;
    /** Identifiers that make a lost row diagnosable. */
    readonly logContext: Readonly<Record<string, unknown>>;
}

/**
 * Writes the `ai_usage` row for one `translateEntity` request.
 *
 * Writes nothing when no provider call spent tokens (every pair skipped, or
 * every call failed before the provider answered). Paid-but-rejected calls
 * (`failedSpend`) are billed with the delivered ones. Never throws:
 * {@link meterAiUsage} logs a failed write at error level and resolves.
 *
 * @param input - {@link MeterTranslationSpendInput}
 * @returns `true` when a row was attempted, `false` when there was no spend.
 */
export async function meterTranslationSpend(input: MeterTranslationSpendInput): Promise<boolean> {
    const { userId, result, startedAtMs, persistenceFailed = false, logContext } = input;
    const delivered = result.translations.some((translation) => translation.success);
    const failedSpend = result.failedSpend;
    if (!delivered && !failedSpend) return false;

    // The row has ONE provider/model. When paid-but-rejected calls ran on a
    // different provider than the delivered ones (a mid-request fallback), their
    // tokens are priced at the delivered provider's rate; the estimate is
    // approximate in that case. With nothing delivered, the failed spend's own
    // provider/model is used.
    await meterAiUsage({
        userId,
        feature: 'translate',
        provider: result.provider || failedSpend?.provider || 'unknown',
        model: result.model || failedSpend?.model || 'unknown',
        promptTokens: result.promptTokens + (failedSpend?.promptTokens ?? 0),
        completionTokens: result.completionTokens + (failedSpend?.completionTokens ?? 0),
        latencyMs: Date.now() - startedAtMs,
        status: delivered && !persistenceFailed ? 'success' : 'error',
        countsTowardQuota: false,
        logContext
    });
    return true;
}
