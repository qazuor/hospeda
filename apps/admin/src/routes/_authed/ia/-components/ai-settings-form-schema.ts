import { AiSettingsValueSchema } from '@repo/schemas';
import { z } from 'zod';
import { type AiSettingsValue, FEATURE_LABELS } from '@/features/ai-settings';
import { validateFormWithZod } from '@/lib/validation/validate-form';
import { ALL_FEATURES, stripClearedParams } from './ai-settings-features.utils';
import { validateSettingsForSave } from './ai-settings-save-guard.utils';

/**
 * What the AI settings form validates before saving: the save guard (HOS-3018) and
 * the ranges of the numeric params. Answers the body to send.
 */
export function aiSettingsFormSchema({
    baseline,
    touched,
    t
}: {
    readonly baseline: () => AiSettingsValue;
    readonly touched: () => ReadonlySet<string>;
    readonly t: (key: string, params?: Record<string, unknown>) => string;
}) {
    return z.custom<AiSettingsValue>().transform((values, ctx) => {
        const refuse = (path: string, message: string) =>
            ctx.issues.push({ code: 'custom', path: path.split('.'), message, input: values });
        const guard = validateSettingsForSave({
            values,
            baseline: baseline(),
            touched: touched(),
            featureIds: ALL_FEATURES
        });
        if (!guard.ok && guard.reason === 'missing') {
            const message = t('admin-pages.ai.settings.saveBlockedMissing', {
                count: guard.featureIds.length,
                features: guard.featureIds.map((id) => FEATURE_LABELS[id]).join(', ')
            });
            for (const id of guard.featureIds) {
                const config = values.features[id];
                const empty = config?.primaryProvider?.trim() ? 'model' : 'primaryProvider';
                refuse(`features.${id}.${empty}`, message);
            }
        } else if (!guard.ok) {
            const field =
                guard.field === 'reasoningEffort' ? 'params.reasoningEffort' : guard.field;
            refuse(
                `features.${guard.featureId}.${field}`,
                t('admin-pages.ai.settings.saveBlockedUntouched', {
                    field: guard.field,
                    feature: FEATURE_LABELS[guard.featureId]
                })
            );
        }
        const body = stripClearedParams(values);
        // Only the params: they are what the browser's own validation used to hold back.
        const errors = validateFormWithZod({
            schema: AiSettingsValueSchema,
            data: Object.fromEntries(Object.entries(body)),
            t
        });
        for (const [path, message] of Object.entries(errors)) {
            if (path.includes('.params.')) refuse(path, message);
        }
        return body;
    });
}
