/**
 * SEO overrides as translatable fields (HOS-3189).
 *
 * HOS-3170 stores the Spanish SEO override in the plain `seo` column and the
 * English and Portuguese ones in `seoI18n.{en,pt}`. Its shape is NOT an
 * `I18nText` (`{ es, en, pt }` strings): one jsonb carries TWO fields, keyed
 * by locale first and by SEO key second. Every helper the translation flow
 * needs to read, merge and validate that shape lives here, so the generic
 * `I18nText` paths only have to ask {@link isSeoTranslatableField} and branch.
 *
 * The `translationMeta` field ids are `seoTitle` / `seoDescription`, the same
 * ids the HOS-3170 backfill (`0247-hos-3170-seo-i18n`) already recorded.
 *
 * @module services/translation/seo-translation-fields
 */

import {
    SEO_DESCRIPTION_LENGTH,
    SEO_TITLE_LENGTH,
    SEO_TRANSLATED_LOCALES,
    type SeoI18n,
    SeoSchema,
    type SeoTranslatedLocale
} from '@repo/schemas';
import type { ContentLocale } from './translatable-entities.js';

/** Service field id → key inside `seo` / `seoI18n.<locale>`. */
export const SEO_FIELD_KEYS = {
    seoTitle: 'title',
    seoDescription: 'description'
} as const;

/** A translatable SEO field id. */
export type SeoTranslatableField = keyof typeof SEO_FIELD_KEYS;

/** The column that stores the translated SEO overrides. */
export const SEO_I18N_COLUMN = 'seoI18n';

/** Error code carried by a result whose translation never fit the bounds. */
export const SEO_LENGTH_ERROR_CODE = 'SEO_LENGTH_OUT_OF_RANGE';

/** Bounds per SEO field, read from the schema's own constants. */
const SEO_LENGTH_BOUNDS: Readonly<
    Record<SeoTranslatableField, { readonly min: number; readonly max: number }>
> = {
    seoTitle: SEO_TITLE_LENGTH,
    seoDescription: SEO_DESCRIPTION_LENGTH
};

/** Human description of each field, used in the retry instruction. */
const SEO_FIELD_DESCRIPTIONS: Readonly<Record<SeoTranslatableField, string>> = {
    seoTitle: 'an SEO page title (the <title> a search engine shows)',
    seoDescription: 'an SEO meta description (the snippet a search engine shows)'
};

/**
 * Whether a service field id is one of the SEO fields.
 *
 * @param field - Service field id, e.g. `'seoTitle'`.
 */
export function isSeoTranslatableField(field: string): field is SeoTranslatableField {
    return Object.hasOwn(SEO_FIELD_KEYS, field);
}

/**
 * Whether a locale stores an SEO override in `seoI18n` (`en` / `pt`).
 * Spanish never does: it is the source and lives in `seo`.
 *
 * @param locale - A content locale.
 */
export function isSeoTranslatedLocale(locale: string): locale is SeoTranslatedLocale {
    return (SEO_TRANSLATED_LOCALES as readonly string[]).includes(locale);
}

/**
 * Length bounds of one SEO field.
 *
 * @param input.field - The SEO field.
 * @returns The inclusive `min` / `max` character bounds.
 */
export function seoLengthBounds({ field }: { readonly field: SeoTranslatableField }): {
    readonly min: number;
    readonly max: number;
} {
    return SEO_LENGTH_BOUNDS[field];
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> {
    return value !== null && typeof value === 'object'
        ? (value as Readonly<Record<string, unknown>>)
        : {};
}

/**
 * Reads the Spanish source of an SEO field from a loaded row's `seo` column.
 *
 * @param input.row - The raw row.
 * @param input.field - The SEO field.
 * @returns Object with `text`, empty when there is no Spanish override.
 */
export function readSeoSourceText({
    row,
    field
}: {
    readonly row: Readonly<Record<string, unknown>>;
    readonly field: SeoTranslatableField;
}): { readonly text: string } {
    const value = asRecord(row.seo)[SEO_FIELD_KEYS[field]];
    return { text: typeof value === 'string' ? value : '' };
}

/**
 * Reads one translated SEO value from a stored `seoI18n`.
 *
 * @param input.seoI18n - The stored `seoI18n` (any shape, `null` included).
 * @param input.field - The SEO field.
 * @param input.locale - `en` or `pt`.
 * @returns Object with `text`, empty when absent.
 */
export function readSeoTranslatedText({
    seoI18n,
    field,
    locale
}: {
    readonly seoI18n: unknown;
    readonly field: SeoTranslatableField;
    readonly locale: SeoTranslatedLocale;
}): { readonly text: string } {
    const value = asRecord(asRecord(seoI18n)[locale])[SEO_FIELD_KEYS[field]];
    return { text: typeof value === 'string' ? value : '' };
}

/**
 * Sets ONE `(field, locale)` value in a `seoI18n`, keeping the other locale and
 * the other key of the same locale exactly as stored.
 *
 * @param input.current - The stored (or already merged) `seoI18n`.
 * @param input.field - The SEO field to set.
 * @param input.locale - `en` or `pt`.
 * @param input.value - The value to set.
 * @returns Object with the merged `seoI18n`.
 */
export function mergeSeoI18nValue({
    current,
    field,
    locale,
    value
}: {
    readonly current: SeoI18n | null | undefined;
    readonly field: SeoTranslatableField;
    readonly locale: SeoTranslatedLocale;
    readonly value: string;
}): { readonly seoI18n: SeoI18n } {
    const base = current ?? {};
    const localeValue = base[locale] ?? {};
    return {
        seoI18n: { ...base, [locale]: { ...localeValue, [SEO_FIELD_KEYS[field]]: value } }
    };
}

/**
 * Validates an AI translation of an SEO field against {@link SeoSchema}.
 *
 * The output is trimmed first (a model often appends a newline). An empty
 * value is rejected even though the schema admits `''`: for the schema `''`
 * means "no override", and an AI result that says nothing is a failure, not
 * a deliberate removal.
 *
 * @param input.field - The SEO field.
 * @param input.text - The raw model output.
 * @returns `{ ok: true, value }` with the trimmed value, or `{ ok: false, length }`.
 */
export function validateSeoTranslation({
    field,
    text
}: {
    readonly field: SeoTranslatableField;
    readonly text: string;
}):
    | { readonly ok: true; readonly value: string }
    | { readonly ok: false; readonly length: number } {
    const value = text.trim();
    const parsed = SeoSchema.shape[SEO_FIELD_KEYS[field]].safeParse(value);
    if (value === '' || !parsed.success) {
        return { ok: false, length: value.length };
    }
    return { ok: true, value };
}

/**
 * Validates a MANUAL SEO value (the admin override). Unlike an AI result, `''`
 * is accepted: it is how an editor removes a translated override.
 *
 * @param input.field - The SEO field.
 * @param input.value - The value the editor typed.
 * @returns Object with `ok`.
 */
export function validateManualSeoValue({
    field,
    value
}: {
    readonly field: SeoTranslatableField;
    readonly value: string;
}): { readonly ok: boolean } {
    return { ok: SeoSchema.shape[SEO_FIELD_KEYS[field]].safeParse(value).success };
}

/**
 * The instruction sent on the FIRST attempt: what the text is (the page's
 * `<title>` or meta description) and the bounds it must fit. Without it a
 * short English title routinely lands under the minimum, and a pair that never
 * fits is paid again on every run.
 *
 * @param input.field - The SEO field.
 * @returns Object with the `instruction` text.
 */
export function buildSeoContextInstruction({ field }: { readonly field: SeoTranslatableField }): {
    readonly instruction: string;
} {
    const { min, max } = SEO_LENGTH_BOUNDS[field];
    return {
        instruction: `This text is ${SEO_FIELD_DESCRIPTIONS[field]}. The translation must be between ${min} and ${max} characters long, inclusive. Return only the translated text.`
    };
}

/**
 * The extra instruction sent on the single retry after an out-of-bounds output.
 *
 * @param input.field - The SEO field.
 * @param input.previousLength - Length of the rejected output.
 * @returns Object with the `instruction` text.
 */
export function buildSeoLengthInstruction({
    field,
    previousLength
}: {
    readonly field: SeoTranslatableField;
    readonly previousLength: number;
}): { readonly instruction: string } {
    const { min, max } = SEO_LENGTH_BOUNDS[field];
    return {
        instruction: `This text is ${SEO_FIELD_DESCRIPTIONS[field]}. A previous translation was ${previousLength} characters long, which is outside the allowed range. Your translation MUST be between ${min} and ${max} characters long, inclusive. Adapt the wording to fit while keeping the meaning. Return only the translated text.`
    };
}

/** Spend of a billed call whose output was not used. */
export interface SeoPaidFailure {
    promptTokens: number;
    completionTokens: number;
    provider: string;
    model: string;
}

/**
 * One translation attempt's outcome. Structurally the same as the service's
 * per-field outcome, so the service passes its own attempt function in.
 */
export interface SeoFieldOutcome {
    result: {
        fieldType: string;
        locale: ContentLocale;
        translatedText: string;
        success: boolean;
        error?: string;
    };
    totalTokens: number;
    promptTokens: number;
    completionTokens: number;
    provider: string | null;
    model: string | null;
    paidFailure?: SeoPaidFailure;
}

/** Billed usage of an outcome: its success usage plus any paid failure. */
function billedUsage(outcome: SeoFieldOutcome): SeoPaidFailure | undefined {
    if (outcome.result.success) {
        return {
            promptTokens: outcome.promptTokens,
            completionTokens: outcome.completionTokens,
            provider: outcome.provider ?? 'unknown',
            model: outcome.model ?? 'unknown'
        };
    }
    return outcome.paidFailure;
}

/** Sums the billed usage of several attempts; `undefined` when none was billed. */
function sumPaid(outcomes: readonly SeoFieldOutcome[]): SeoPaidFailure | undefined {
    let total: SeoPaidFailure | undefined;
    for (const outcome of outcomes) {
        const usage = billedUsage(outcome);
        if (!usage) continue;
        total = {
            promptTokens: (total?.promptTokens ?? 0) + usage.promptTokens,
            completionTokens: (total?.completionTokens ?? 0) + usage.completionTokens,
            provider: usage.provider,
            model: usage.model
        };
    }
    return total;
}

/**
 * Translates one SEO field and guarantees the result fits {@link SeoSchema}.
 *
 * 1. Runs `attempt` once with the page context and the bounds
 *    ({@link buildSeoContextInstruction}).
 * 2. If the output is out of bounds, runs it ONCE more with an explicit
 *    length instruction ({@link buildSeoLengthInstruction}).
 * 3. If it is still out of bounds, returns a FAILED outcome carrying
 *    {@link SEO_LENGTH_ERROR_CODE}: the caller never persists a failed result,
 *    so an invalid value is never saved.
 *
 * Every billed call is accounted for: a successful retry reports the tokens of
 * both calls, and a final failure reports them as `paidFailure` (HOS-2658 AC-19).
 *
 * @param input.field - The SEO field.
 * @param input.sourceText - The Spanish source (kept as `translatedText` on failure).
 * @param input.attempt - Runs one provider call, optionally with an extra instruction.
 * @returns The outcome to record for this `(field, locale)` pair.
 */
export async function translateSeoFieldWithLengthCheck({
    field,
    sourceText,
    attempt
}: {
    readonly field: SeoTranslatableField;
    readonly sourceText: string;
    readonly attempt: (input: { readonly lengthInstruction?: string }) => Promise<SeoFieldOutcome>;
}): Promise<SeoFieldOutcome> {
    const first = await attempt({
        lengthInstruction: buildSeoContextInstruction({ field }).instruction
    });
    if (!first.result.success) return first;
    const firstCheck = validateSeoTranslation({ field, text: first.result.translatedText });
    if (firstCheck.ok) {
        return { ...first, result: { ...first.result, translatedText: firstCheck.value } };
    }

    const { instruction } = buildSeoLengthInstruction({
        field,
        previousLength: firstCheck.length
    });
    const second = await attempt({ lengthInstruction: instruction });
    if (!second.result.success) {
        const paidFailure = sumPaid([first, second]);
        return { ...second, ...(paidFailure ? { paidFailure } : {}) };
    }
    const secondCheck = validateSeoTranslation({ field, text: second.result.translatedText });
    if (secondCheck.ok) {
        return {
            ...second,
            result: { ...second.result, translatedText: secondCheck.value },
            totalTokens: first.totalTokens + second.totalTokens,
            promptTokens: first.promptTokens + second.promptTokens,
            completionTokens: first.completionTokens + second.completionTokens
        };
    }

    const { min, max } = SEO_LENGTH_BOUNDS[field];
    const paidFailure = sumPaid([first, second]);
    return {
        result: {
            fieldType: second.result.fieldType,
            locale: second.result.locale,
            translatedText: sourceText,
            success: false,
            error: `${SEO_LENGTH_ERROR_CODE}: "${field}" translation stayed ${secondCheck.length} characters after one retry (allowed ${min}-${max}); not saved`
        },
        totalTokens: 0,
        promptTokens: 0,
        completionTokens: 0,
        provider: null,
        model: null,
        ...(paidFailure ? { paidFailure } : {})
    };
}
