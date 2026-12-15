/**
 * Enum glossary lines for the listing AI search prompts (HOS-3049).
 *
 * Same mechanism as the accommodation glossary (`search-glossary.ts`,
 * HOS-3016): the words for an enum value are its `@repo/i18n` display label in
 * es/en/pt plus a small typed list of colloquial synonyms the labels do not
 * carry. Keying the synonyms by the enum makes a new enum value a compile
 * error until it is covered.
 *
 * @module apps/api/routes/ai/protected/listing-search/listing-search.glossary
 */

import { trans } from '@repo/i18n';
import { GLOSSARY_LOCALES } from '../search-glossary.js';

/**
 * Renders one glossary line per enum value: `VALUE: label, synonym, ...`.
 *
 * @param input.values - The enum values, in catalog order.
 * @param input.labelKey - i18n key of a value's display label.
 * @param input.synonyms - Colloquial words per value (any locale).
 * @returns One indented line per value.
 */
export function buildEnumGlossaryLines<E extends string>(input: {
    readonly values: readonly E[];
    readonly labelKey: (value: E) => string;
    readonly synonyms: Readonly<Record<E, readonly string[]>>;
}): readonly string[] {
    return input.values.map((value) => {
        const words: string[] = [];
        for (const locale of GLOSSARY_LOCALES) {
            const label = trans[locale]?.[input.labelKey(value)];
            if (typeof label === 'string' && label.trim() !== '') words.push(label);
        }
        words.push(...input.synonyms[value]);
        const unique = [...new Set(words.map((word) => word.trim().toLowerCase()))];
        return `  ${value}: ${unique.join(', ')}`;
    });
}
