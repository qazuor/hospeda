/**
 * @file ai-settings-features.utils.ts
 * @description The feature list, defaults and form hydration for the AI settings page.
 *
 * Extracted from `settings.tsx` so the three things that MUST agree with
 * `AiFeatureSchema` — the rendered list, the defaults map and the hydration of
 * a server response into form values — can be asserted against the enum by
 * `ai-settings-features.utils.test.ts` instead of living as unreachable consts
 * inside a route module.
 *
 * ## Why this coupling is load-bearing (HOS-1220)
 *
 * `AiFeaturesMapSchema` is a FULL `z.record` over `AiFeatureSchema`, used on both
 * write boundaries: the PUT request body and the parse `readAiSettings` performs
 * on every read. That makes a missing feature key fail in two directions:
 *
 * - Missing from a form submission → the PUT body is incomplete and the save is
 *   rejected.
 * - Missing from the STORED blob → `readAiSettings` throws `AiSettingsParseError`
 *   upstream of `createConfiguredAiService`, so EVERY AI feature answers 400.
 *   Two unconfigured keys took down the seven that were configured.
 *
 * HOS-400 and HOS-2105 widened the enum and
 * updated `AiFeatureId` and `FEATURE_LABELS`, but not the lists here — so the
 * operator could neither see nor configure the two features whose absence was
 * breaking everything. The guard test exists so the next enum member cannot
 * repeat that.
 */

import { trans } from '@repo/i18n';
import type { AiFeatureId, AiSettingsValue } from '@/features/ai-settings';

/**
 * Every feature the settings form renders and submits, in display order.
 *
 * The three chats sit together: they are one product, split per vertical so each
 * vertical's monthly quota counts its own `ai_usage` rows (HOS-400).
 */
export const ALL_FEATURES: readonly AiFeatureId[] = [
    'text_improve',
    'chat',
    'chat_venue',
    'chat_experience',
    'search',
    'support',
    'translate',
    'accommodation_import',
    'post_generate',
    'faq_draft',
    'whatsapp_assistant',
    'whatsapp_assistant_step',
    'whatsapp_transcription'
];

/**
 * The neutral per-feature configuration used for a feature the stored blob does
 * not carry: switched off, routed at the `stub` provider.
 *
 * It calls no real provider and spends nothing — it only makes the document
 * complete enough to parse and to submit.
 */
const NEUTRAL_FEATURE_CONFIG = {
    enabled: false,
    primaryProvider: 'stub',
    fallbackChain: [],
    model: 'gpt-4o-mini',
    params: {}
} as const;

/** Default settings blob used when the API returns an empty/missing value. */
export const DEFAULT_SETTINGS: AiSettingsValue = {
    providers: {
        openai: { enabled: false },
        anthropic: { enabled: false },
        stub: { enabled: true }
    },
    features: Object.fromEntries(
        ALL_FEATURES.map((featureId) => [featureId, { ...NEUTRAL_FEATURE_CONFIG }])
    ) as AiSettingsValue['features']
};

/**
 * Merges a server settings blob with the defaults so every feature key exists.
 *
 * Derived from {@link ALL_FEATURES} rather than spelled out key by key: the
 * hand-written version silently dropped the two features HOS-400 added, and a
 * key missing here goes out as an incomplete PUT body that the full-record
 * schema rejects.
 *
 * @param settings - The blob from `GET /api/v1/admin/ai/settings`, or `undefined`
 *   before it loads.
 * @returns A complete blob safe to seed the form with. Top-level fields the form
 *   does not edit are carried through untouched.
 */
export function toFormValues(settings: AiSettingsValue | undefined): AiSettingsValue {
    if (!settings) {
        return DEFAULT_SETTINGS;
    }

    const features = Object.fromEntries(
        ALL_FEATURES.map((featureId) => [
            featureId,
            settings.features[featureId] ?? DEFAULT_SETTINGS.features[featureId]
        ])
    ) as AiSettingsValue['features'];

    // Spread first: the PUT replaces the whole blob, so every top-level field the
    // form does not edit (costCeilings, modelRates, moderation, any future one)
    // must round-trip unchanged or the next save silently erases it (HOS-2096).
    return {
        ...settings,
        providers: settings.providers ?? DEFAULT_SETTINGS.providers,
        features
    };
}

/** Features whose route reads `params.maxTokens` (the accommodation, venue and experience chats). */
const CHAT_FEATURES: readonly AiFeatureId[] = ['chat', 'chat_venue', 'chat_experience'];

/**
 * Output-token cap the chat route applies when `params.maxTokens` is unset.
 * Mirrors `DEFAULT_CHAT_MAX_OUTPUT_TOKENS` in `apps/api/src/routes/ai/protected/chat.ts`.
 */
export const CHAT_DEFAULT_MAX_TOKENS = 1024;

/**
 * Placeholder and help text for the per-feature "Max tokens" input (HOS-2095).
 *
 * The placeholder must name only a default the server really uses. Today only
 * the chat features read `params.maxTokens`; no other feature applies `params`.
 *
 * @param input - The feature the input belongs to.
 * @returns `placeholder` (empty when the feature has no default) and `helpText`.
 */
export function getMaxTokensHint(input: { readonly featureId: AiFeatureId }): {
    readonly placeholder: string;
    readonly helpText: string;
} {
    if (CHAT_FEATURES.includes(input.featureId)) {
        return {
            placeholder: String(CHAT_DEFAULT_MAX_TOKENS),
            helpText:
                trans.es['admin-pages.aiMaxTokens.chat']?.replace(
                    '{{default}}',
                    String(CHAT_DEFAULT_MAX_TOKENS)
                ) ?? ''
        };
    }
    return {
        placeholder: '',
        helpText: trans.es['admin-pages.aiMaxTokens.ignored'] ?? ''
    };
}

/**
 * Form value of a numeric param the operator emptied (HOS-3033).
 *
 * TanStack Form falls back to a field's default when its value is `undefined`, so
 * clearing a stored `temperature` with `undefined` left the stored value in place and
 * the form never became dirty. `null` is a real value, so it sticks and counts as a
 * change; {@link stripClearedParams} turns it back into an absent param before saving.
 * The cast is the only place the form type is bent: `AiModelParams` stays optional-only.
 */
// TYPE-WORKAROUND: AiModelParams is optional-only, but the form needs a non-undefined "cleared" value.
export const CLEARED_PARAM = null as unknown as undefined;

/**
 * Removes every param the operator cleared, so it is absent from the payload sent to the API.
 *
 * @param settings - The form values about to be saved.
 * @returns A copy where `null` or `undefined` params are not present at all.
 */
export function stripClearedParams(settings: AiSettingsValue): AiSettingsValue {
    const features = Object.fromEntries(
        Object.entries(settings.features).map(([featureId, config]) => {
            if (!config) return [featureId, config];
            const params = Object.fromEntries(
                Object.entries(config.params ?? {}).filter(
                    ([, value]) => value !== null && value !== undefined
                )
            );
            return [featureId, { ...config, params }];
        })
    ) as AiSettingsValue['features'];
    return { ...settings, features };
}
