/**
 * Mapping between the settings form (text inputs) and the stored
 * `whatsapp.spendAlert` value (HOS-3020).
 */
import {
    WHATSAPP_PRICING_CATEGORIES,
    type WhatsAppSpendAlertSettings,
    WhatsAppSpendAlertSettingsSchema
} from '@repo/schemas';
import { inputToMicro, microToInput } from './format';

/** What the form holds. */
export interface SpendSettingsFormValues {
    /** USD amounts separated by `;` or spaces. */
    readonly thresholds: string;
    /** USD per message per category; empty means no price. */
    readonly prices: Record<string, string>;
    /** Email addresses separated by commas or spaces. */
    readonly recipients: string;
}

/** Splits a list typed by hand. */
function split(text: string, separators: RegExp): string[] {
    return text
        .split(separators)
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
}

/** The form values of a stored setting (empty when never saved). */
export function settingsToFormValues(
    settings: WhatsAppSpendAlertSettings | null
): SpendSettingsFormValues {
    return {
        thresholds: (settings?.thresholdsMicroUsd ?? []).map(microToInput).join('; '),
        prices: Object.fromEntries(
            WHATSAPP_PRICING_CATEGORIES.map((category) => {
                const price = settings?.pricesMicroUsd[category];
                return [category, price === undefined ? '' : microToInput(price)];
            })
        ),
        recipients: (settings?.recipients ?? []).join(', ')
    };
}

/**
 * Builds the value to save.
 *
 * @param input.values - The typed values.
 * @param input.stored - The stored setting: prices of categories the form does not show are kept.
 * @returns The setting, or the invalid field.
 */
export function formValuesToSettings({
    values,
    stored
}: {
    readonly values: SpendSettingsFormValues;
    readonly stored: WhatsAppSpendAlertSettings | null;
}):
    | { readonly ok: true; readonly settings: WhatsAppSpendAlertSettings }
    | { readonly ok: false; readonly field: 'thresholds' | 'prices' | 'recipients' } {
    const thresholds = split(values.thresholds, /[;\s]+/).map(inputToMicro);
    if (thresholds.some((value) => value === null)) return { ok: false, field: 'thresholds' };

    const prices: Record<string, number> = { ...(stored?.pricesMicroUsd ?? {}) };
    for (const [category, text] of Object.entries(values.prices)) {
        if (text.trim() === '') {
            delete prices[category];
            continue;
        }
        const price = inputToMicro(text);
        if (price === null) return { ok: false, field: 'prices' };
        prices[category] = price;
    }

    const parsed = WhatsAppSpendAlertSettingsSchema.safeParse({
        thresholdsMicroUsd: (thresholds as number[]).sort((a, b) => a - b),
        pricesMicroUsd: prices,
        recipients: split(values.recipients, /[,;\s]+/)
    });
    if (parsed.success) return { ok: true, settings: parsed.data };
    const path = parsed.error.issues[0]?.path[0];
    return {
        ok: false,
        field:
            path === 'recipients'
                ? 'recipients'
                : path === 'pricesMicroUsd'
                  ? 'prices'
                  : 'thresholds'
    };
}
