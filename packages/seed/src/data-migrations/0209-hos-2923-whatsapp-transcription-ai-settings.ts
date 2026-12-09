/**
 * @fileoverview
 * Data migration: 0209-hos-2923-whatsapp-transcription-ai-settings
 *
 * HOS-2923 appended `whatsapp_transcription` (speech-to-text of WhatsApp voice
 * notes) to `AiFeatureSchema`. The stored `ai_settings` blob is validated as a
 * full record over every `AiFeature` on write, and a feature with no entry is
 * refused at runtime, so this migration adds the key on live environments.
 *
 * - The entry routes to OpenAI with `gpt-transcribe`, the model the owner
 *   chose after Phase 0 (2026-12-09), with no fallback: a speech-to-text call
 *   is not something a text provider can serve. It is ENABLED: it only runs
 *   from the WhatsApp assistant, which has its own kill-switch
 *   (`whatsapp_assistant`) and its own env flag.
 * - Without an `openai` provider in the blob the entry is the disabled `stub`
 *   fallback instead, for an operator to route from the admin editor.
 * - Both entries carry `dailyLimitPerUser: 30`, the per-user daily cap of
 *   transcribed voice notes (HOS-2923 review, coordinator decision M3).
 * - Additive and idempotent: an entry already present is never overwritten.
 *   The patched blob is validated against `AiSettingsValueSchema` and the
 *   write is refused when it is still invalid for an unrelated reason.
 *
 * Baseline: there is no seed fixture for `ai_settings.features` (the blob is
 * operator-created), so this migration is the whole dual-write, as for 0201.
 */
import { aiSettings, eq, SYSTEM_USER_ID } from '@repo/db';
import { AiSettingsKeySchema, AiSettingsValueSchema } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration. */
export const meta = {
    name: '0209-hos-2923-whatsapp-transcription-ai-settings',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Feature key HOS-2923 added, spelled as a literal so the delta stays fixed. */
const FEATURE_KEY = 'whatsapp_transcription';

/**
 * The entry written when the blob has an OpenAI provider.
 *
 * LEGAL: the privacy policy (`privacy.json`, section `whatsappVoiceNotes`)
 * names OpenAI as the processor of the audio. Routing to another provider
 * requires changing that text first.
 */
const OPENAI_FEATURE_CONFIG = {
    enabled: true,
    primaryProvider: 'openai',
    fallbackChain: [],
    model: 'gpt-transcribe',
    params: {},
    dailyLimitPerUser: 30
} as const;

/** The entry written when it does not: disabled, on the `stub` provider. */
const FALLBACK_FEATURE_CONFIG = {
    enabled: false,
    primaryProvider: 'stub',
    fallbackChain: [],
    model: 'gpt-transcribe',
    params: {},
    dailyLimitPerUser: 30
} as const;

/** Adds the WhatsApp transcription AI feature when absent. */
export async function up({ db }: SeedMigrationCtx): Promise<SeedMigrationResult> {
    const key = AiSettingsKeySchema.value;
    const rows = await db
        .select({ value: aiSettings.value })
        .from(aiSettings)
        .where(eq(aiSettings.key, key))
        .limit(1);
    const row = rows[0];
    if (!row) {
        return {
            summary: 'HOS-2923: no global AI settings row exists.',
            counts: { featuresAdded: 0 }
        };
    }
    const blob = row.value as Record<string, unknown>;
    const features: Record<string, unknown> =
        blob.features && typeof blob.features === 'object'
            ? { ...(blob.features as Record<string, unknown>) }
            : {};
    if (FEATURE_KEY in features) {
        return {
            summary: 'HOS-2923: WhatsApp transcription feature already configured.',
            counts: { featuresAdded: 0 }
        };
    }
    const providers =
        blob.providers && typeof blob.providers === 'object'
            ? (blob.providers as Record<string, unknown>)
            : {};
    const config = 'openai' in providers ? OPENAI_FEATURE_CONFIG : FALLBACK_FEATURE_CONFIG;
    features[FEATURE_KEY] = { ...config, fallbackChain: [...config.fallbackChain] };
    const parsed = AiSettingsValueSchema.safeParse({ ...blob, features });
    if (!parsed.success) {
        const issues = parsed.error.issues
            .slice(0, 5)
            .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
            .join('; ');
        throw new Error(
            `HOS-2923: patched ai_settings blob fails AiSettingsValueSchema, refusing to write. Issues: ${issues}`
        );
    }
    await db
        .update(aiSettings)
        .set({
            value: parsed.data as Record<string, unknown>,
            updatedBy: SYSTEM_USER_ID,
            updatedAt: new Date()
        })
        .where(eq(aiSettings.key, key));
    return {
        summary: `HOS-2923: added ${FEATURE_KEY} to ai_settings.features (${config.primaryProvider}, ${config.enabled ? 'enabled' : 'disabled'}).`,
        counts: { featuresAdded: 1 }
    };
}
