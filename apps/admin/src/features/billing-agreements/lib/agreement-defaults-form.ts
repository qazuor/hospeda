import { type AgreementDefaultsValue, AgreementDefaultsValueSchema } from '@repo/schemas';
import { parseProposalInteger } from '@/features/billing-proposals/lib/proposal-form-numbers';
import { parseMajorToMinor } from '@/lib/format-helpers';

/** The fields as typed: a half-written number must stay as written. The amount is in pesos. */
export interface AgreementDefaultsForm {
    readonly defaultGraceDays: string;
    readonly maxCharge: string;
    readonly linkExpiryDays: string;
    readonly applyingStaleHours: string;
}

export type AgreementDefaultsField = keyof AgreementDefaultsForm;

/** Which form field each property of the stored value comes from. */
const FIELD_OF = {
    defaultGraceDays: 'defaultGraceDays',
    maxChargeMinor: 'maxCharge',
    linkExpiryDays: 'linkExpiryDays',
    applyingStaleHours: 'applyingStaleHours'
} as const satisfies Record<keyof AgreementDefaultsValue, AgreementDefaultsField>;

/** Centavos as the text a person types in pesos, `1234,5` style; no thousands dots. */
function minorToText({ amountMinor }: { readonly amountMinor: number }): string {
    const cents = amountMinor % 100;
    const pesos = String((amountMinor - cents) / 100);
    return cents === 0 ? pesos : `${pesos},${String(cents).padStart(2, '0')}`;
}

/** The stored value as form texts. */
export function toDefaultsForm({
    value
}: {
    readonly value: AgreementDefaultsValue;
}): AgreementDefaultsForm {
    return {
        defaultGraceDays: String(value.defaultGraceDays),
        maxCharge: minorToText({ amountMinor: value.maxChargeMinor }),
        linkExpiryDays: String(value.linkExpiryDays),
        applyingStaleHours: String(value.applyingStaleHours)
    };
}

/** Validates the typed texts against the schema the API applies. */
export function parseDefaultsForm({
    form
}: {
    readonly form: AgreementDefaultsForm;
}):
    | { readonly value: AgreementDefaultsValue; readonly invalid: readonly never[] }
    | { readonly value: null; readonly invalid: readonly AgreementDefaultsField[] } {
    const integer = (text: string) => parseProposalInteger({ text }) ?? Number.NaN;
    const result = AgreementDefaultsValueSchema.safeParse({
        defaultGraceDays: integer(form.defaultGraceDays),
        maxChargeMinor: parseMajorToMinor({ text: form.maxCharge }) ?? Number.NaN,
        linkExpiryDays: integer(form.linkExpiryDays),
        applyingStaleHours: integer(form.applyingStaleHours)
    });
    if (result.success) return { value: result.data, invalid: [] };
    return {
        value: null,
        invalid: result.error.issues.map(
            (issue) => FIELD_OF[issue.path[0] as keyof AgreementDefaultsValue]
        )
    };
}
