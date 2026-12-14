/**
 * @file ai-settings-save-guard.utils.ts
 * @description Pure save-time guard for the AI settings form (HOS-3018).
 *
 * `PUT /api/v1/admin/ai/settings` replaces the WHOLE blob, so a form that emptied
 * a feature's provider or model (or silently rewrote a value the operator never
 * touched) would strip the routing of every AI feature in production. The guard
 * refuses such a save before it leaves the browser.
 *
 * Root cause that motivated it: Radix `Select` dispatches a synthetic `change`
 * event with `''` when its `value` changes to an option that is not registered
 * in its hidden native `<select>` yet. The form received `onValueChange('')` and
 * stored an empty provider, even though the stored value was perfectly valid.
 * The selects now ignore empty values and this guard is the second line of
 * defence.
 */

import type { AiFeatureId, AiSettingsValue } from '@/features/ai-settings';

/** The per-feature fields the operator edits through selects. */
export type GuardedField = 'primaryProvider' | 'model' | 'reasoningEffort';

/** Builds the key used to record that the operator edited a field. */
export function buildTouchedKey(params: {
    readonly featureId: AiFeatureId;
    readonly field: GuardedField;
}): string {
    return `${params.featureId}.${params.field}`;
}

/** Result of {@link validateSettingsForSave}. */
export type SaveGuardResult =
    | { readonly ok: true }
    | {
          readonly ok: false;
          readonly reason: 'missing';
          readonly featureIds: readonly AiFeatureId[];
      }
    | {
          readonly ok: false;
          readonly reason: 'untouched-changed';
          readonly featureId: AiFeatureId;
          readonly field: GuardedField;
      };

const readField = (
    config: AiSettingsValue['features'][AiFeatureId],
    field: GuardedField
): string | undefined =>
    field === 'reasoningEffort' ? config?.params?.reasoningEffort : config?.[field];

/**
 * Decides whether the form values may be sent to the API.
 *
 * Refuses when (1) any feature would end up without `primaryProvider` or `model`,
 * or (2) a provider / model / reasoning effort differs from the loaded baseline
 * although the operator never edited that field.
 *
 * @param params.values - The form values about to be saved.
 * @param params.baseline - The values loaded from the server (hydrated form values).
 * @param params.touched - Keys built by {@link buildTouchedKey} for edited fields.
 * @param params.featureIds - The features the form renders.
 * @returns `{ ok: true }` or the first failing rule with its details.
 */
export function validateSettingsForSave(params: {
    readonly values: AiSettingsValue;
    readonly baseline: AiSettingsValue;
    readonly touched: ReadonlySet<string>;
    readonly featureIds: readonly AiFeatureId[];
}): SaveGuardResult {
    const { values, baseline, touched, featureIds } = params;

    const missing = featureIds.filter((id) => {
        const config = values.features[id];
        return !config?.primaryProvider?.trim() || !config?.model?.trim();
    });
    if (missing.length > 0) {
        return { ok: false, reason: 'missing', featureIds: missing };
    }

    for (const featureId of featureIds) {
        for (const field of ['primaryProvider', 'model', 'reasoningEffort'] as const) {
            const changed =
                readField(values.features[featureId], field) !==
                readField(baseline.features[featureId], field);
            if (changed && !touched.has(buildTouchedKey({ featureId, field }))) {
                return { ok: false, reason: 'untouched-changed', featureId, field };
            }
        }
    }

    return { ok: true };
}
