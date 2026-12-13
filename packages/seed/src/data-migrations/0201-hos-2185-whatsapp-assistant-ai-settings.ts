/**
 * @fileoverview
 * Data migration: 0201-hos-2185-whatsapp-assistant-ai-settings
 *
 * HOS-2185 T-010 appended `whatsapp_assistant` and `whatsapp_assistant_step` to
 * `AiFeatureSchema`. The stored `ai_settings` blob is validated as a full
 * record over every `AiFeature`, so without these two keys every AI read on a
 * live environment would fail (the HOS-1220 failure mode). This migration adds
 * them.
 *
 * - Both keys are cloned from the row's own `chat` entry (provider, fallback
 *   chain, model, params), as 0101 and 0167 do, but with `enabled: false`: the
 *   assistant is not launched and sits behind
 *   `HOSPEDA_WHATSAPP_ASSISTANT_ENABLED=false`, so it must not inherit the
 *   chat kill-switch state. An operator turns it on from the admin editor.
 * - Additive and idempotent: a key already present is never overwritten, and a
 *   re-run with both present does not touch the row.
 * - With no `chat` entry the disabled `stub` fallback is used; the patched blob
 *   is then validated against `AiSettingsValueSchema` and the write is refused
 *   if it is still invalid for an unrelated reason.
 *
 * Baseline: there is no seed fixture for `ai_settings.features` (the blob is
 * operator-created; `required/aiSettings.seed.ts` only promotes cost
 * ceilings, and never synthesises a blob), so this migration is the whole
 * dual-write, as for 0177.
 */
import { aiSettings, eq, SYSTEM_USER_ID } from '@repo/db';
import { AiSettingsKeySchema, AiSettingsValueSchema } from '@repo/schemas';
import type { SeedMigrationCtx, SeedMigrationModule, SeedMigrationResult } from './types.js';

/** Ledger identity of this migration. */
export const meta = {
    name: '0201-hos-2185-whatsapp-assistant-ai-settings',
    group: 'required',
    destructive: false
} as const satisfies SeedMigrationModule['meta'];

/** Feature keys HOS-2185 added, spelled as literals so the delta stays fixed. */
const NEW_FEATURE_KEYS = ['whatsapp_assistant', 'whatsapp_assistant_step'] as const;

/**
 * Feature keys appended to `AiFeatureSchema` AFTER this migration, each added
 * to the stored blob by a later data-migration. `AiSettingsValueSchema` is the
 * schema of today's code, so on an environment where this migration runs late
 * (prod, behind a promotion) it already demands those keys, and the later
 * migration that adds them has not run yet. Their absence is tolerated here
 * and nothing else is: the later migration validates the blob in full.
 *
 * - `whatsapp_transcription`: added by 0210-hos-2923.
 */
const LATER_FEATURE_KEYS: readonly string[] = ['whatsapp_transcription'];

/** Fallback config when the blob has no `chat` entry: disabled, on the `stub` provider. */
const FALLBACK_FEATURE_CONFIG = {
    enabled: false,
    primaryProvider: 'stub',
    fallbackChain: [],
    model: 'gpt-6-luna',
    params: {}
} as const;

/**
 * True when a validation issue only reports a missing key that a later
 * migration adds (see {@link LATER_FEATURE_KEYS}).
 *
 * @param input.issue - One Zod issue from validating the patched blob.
 * @param input.features - The patched features map.
 * @returns Whether the issue is that tolerated gap and nothing else.
 */
function isLaterFeatureGap({
    issue,
    features
}: {
    readonly issue: { readonly path: readonly PropertyKey[] };
    readonly features: Record<string, unknown>;
}): boolean {
    const [root, featureKey, ...rest] = issue.path;
    return (
        root === 'features' &&
        typeof featureKey === 'string' &&
        rest.length === 0 &&
        LATER_FEATURE_KEYS.includes(featureKey) &&
        !(featureKey in features)
    );
}

/** Adds the two WhatsApp assistant AI features (disabled) when absent. */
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
            summary: 'HOS-2185: no global AI settings row exists.',
            counts: { featuresAdded: 0 }
        };
    }
    const blob = row.value as Record<string, unknown>;
    const features: Record<string, unknown> =
        blob.features && typeof blob.features === 'object'
            ? { ...(blob.features as Record<string, unknown>) }
            : {};
    const missing = NEW_FEATURE_KEYS.filter((featureKey) => !(featureKey in features));
    if (missing.length === 0) {
        return {
            summary: 'HOS-2185: WhatsApp assistant features already configured.',
            counts: { featuresAdded: 0 }
        };
    }
    const chat = features.chat;
    const template =
        chat && typeof chat === 'object'
            ? (chat as Record<string, unknown>)
            : FALLBACK_FEATURE_CONFIG;
    for (const featureKey of missing) {
        features[featureKey] = { ...template, enabled: false };
    }
    const patched = { ...blob, features };
    const parsed = AiSettingsValueSchema.safeParse(patched);
    const blockingIssues = parsed.success
        ? []
        : parsed.error.issues.filter((issue) => !isLaterFeatureGap({ issue, features }));
    if (blockingIssues.length > 0) {
        const issues = blockingIssues
            .slice(0, 5)
            .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
            .join('; ');
        throw new Error(
            `HOS-2185: patched ai_settings blob fails AiSettingsValueSchema, refusing to write. Issues: ${issues}`
        );
    }
    await db
        .update(aiSettings)
        .set({
            value: (parsed.success ? parsed.data : patched) as Record<string, unknown>,
            updatedBy: SYSTEM_USER_ID,
            updatedAt: new Date()
        })
        .where(eq(aiSettings.key, key));
    return {
        summary: `HOS-2185: added ${missing.join(', ')} to ai_settings.features (disabled).`,
        counts: { featuresAdded: missing.length }
    };
}
