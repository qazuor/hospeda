/**
 * Synonym glossary for the conversational AI search prompt (HOS-3016).
 *
 * ## Why
 *
 * The slot-extraction prompt used to hand the model only the English enum
 * values (`HOUSE`, `COUNTRY_HOUSE`, ...) and bare amenity slugs. With no local
 * names to anchor on, the model guessed: "casa quinta" became `HOUSE` (a type
 * production has zero listings of) while casas quinta are `COUNTRY_HOUSE`.
 * The search returned nothing and the reply still read as if it understood.
 *
 * ## Where the words come from
 *
 * Nothing here is a second copy of a catalog:
 *
 * - **Accommodation types**: the display name comes from `@repo/i18n`
 *   (`accommodations.types.<enum, lowercased>`) in es/en/pt, so a new enum value
 *   with a translated label shows up in the glossary on its own. Colloquial
 *   words that no label carries ("casa quinta", "depto", "chacra") live in
 *   {@link ACCOMMODATION_TYPE_SYNONYMS}, a small typed map keyed by the enum:
 *   adding an enum value without an entry is a compile error.
 * - **Amenities and features**: derived from `AMENITY_ALLOWLIST` /
 *   `FEATURE_ALLOWLIST`, which already map every natural-language term to its
 *   slug. The prompt used to ship only the de-duplicated slugs; the terms were
 *   used server-side and never shown to the model.
 * - **Pets**: pets are a house rule, not a catalog row (HOS-2060), so they have
 *   no allowlist entry. They reach the search through the `allowsPets` flag and
 *   their words live in {@link PET_TERMS}.
 *
 * The block carries its own usage instructions, so it works whatever text an
 * operator has put in the editable `ai_prompt_versions` row.
 *
 * @module apps/api/routes/ai/protected/search-glossary
 */

import { type Locale, trans } from '@repo/i18n';
import { AccommodationTypeEnum } from '@repo/schemas';
import { AMENITY_ALLOWLIST, FEATURE_ALLOWLIST } from './amenity-allowlist.js';

/** Locales the glossary is rendered for. */
export const GLOSSARY_LOCALES = ['es', 'en', 'pt'] as const satisfies readonly Locale[];

/** One of the supported glossary locales. */
export type GlossaryLocale = (typeof GLOSSARY_LOCALES)[number];

/**
 * Colloquial words per accommodation type that the i18n display labels do not
 * carry. Keyed by the enum so a new type fails the build until it is covered.
 *
 * Never list a word under two types: the point of the glossary is that each
 * word has exactly one meaning. "casa" alone stays with `HOUSE` (its label);
 * the compound "casa quinta" is the one that belongs to `COUNTRY_HOUSE`.
 */
export const ACCOMMODATION_TYPE_SYNONYMS: Readonly<
    Record<AccommodationTypeEnum, Readonly<Record<GlossaryLocale, readonly string[]>>>
> = {
    [AccommodationTypeEnum.APARTMENT]: {
        es: ['depto', 'dpto', 'departamento'],
        en: ['flat', 'apt'],
        pt: ['apto']
    },
    [AccommodationTypeEnum.HOUSE]: {
        es: ['casa entera', 'casa completa'],
        en: ['home', 'entire house'],
        pt: ['casa inteira']
    },
    [AccommodationTypeEnum.COUNTRY_HOUSE]: {
        es: ['casa quinta', 'casaquinta', 'quinta', 'casa de campo', 'chacra'],
        en: ['country home', 'farmhouse', 'weekend house'],
        // HOS-3081: the pt label gained its accent; users still type it without.
        pt: ['chácara', 'chacara', 'sítio', 'casa de campo']
    },
    [AccommodationTypeEnum.CABIN]: {
        es: ['cabaña', 'cabañas', 'cabana'],
        en: ['cabins', 'lodge', 'chalet'],
        pt: ['cabana', 'chalé']
    },
    [AccommodationTypeEnum.HOTEL]: { es: [], en: [], pt: [] },
    [AccommodationTypeEnum.HOSTEL]: {
        es: ['hostel', 'albergue'],
        en: ['backpackers'],
        pt: ['albergue']
    },
    [AccommodationTypeEnum.CAMPING]: {
        es: ['camping', 'acampar', 'carpa'],
        en: ['campsite', 'campground'],
        pt: ['acampamento']
    },
    [AccommodationTypeEnum.ROOM]: {
        es: ['habitación', 'pieza', 'cuarto'],
        en: ['bedroom for rent'],
        pt: ['quarto']
    },
    [AccommodationTypeEnum.MOTEL]: { es: [], en: [], pt: [] },
    [AccommodationTypeEnum.RESORT]: {
        es: ['complejo', 'complejo de cabañas'],
        en: ['holiday complex'],
        pt: ['complexo turístico']
    },
    [AccommodationTypeEnum.APART_HOTEL]: {
        es: ['aparthotel', 'apart'],
        en: ['aparthotel'],
        pt: ['aparthotel']
    },
    [AccommodationTypeEnum.ESTANCIA]: {
        es: ['estancia', 'finca'],
        en: ['ranch'],
        pt: ['fazenda']
    },
    [AccommodationTypeEnum.BED_AND_BREAKFAST]: {
        es: ['b&b', 'bnb', 'hospedaje con desayuno'],
        en: ['b&b', 'bnb'],
        pt: ['b&b', 'pousada']
    }
};

/**
 * Words that ask for a complex: one place with several units (HOS-55). They fill
 * `entities.family`, not a type, and the per-request FAMILY RULES carry them.
 *
 * Some are also colloquial names of `RESORT`. While the public can find a complex
 * the glossary leaves them out of that line, or "un complejo" would search for
 * resorts; until then they keep the meaning they always had. "Complejo turístico"
 * stays with `RESORT` in both cases: it is the label of that class.
 */
export const COMPLEX_TERMS: Readonly<Record<GlossaryLocale, readonly string[]>> = {
    es: ['complejo', 'complejo de cabañas', 'cabañas en complejo'],
    en: ['complex', 'cabin complex', 'cabins in a complex'],
    pt: ['complexo', 'complexo de cabanas', 'cabanas em complexo']
};

/**
 * Words that mean "pets allowed" per locale. They feed the `allowsPets` flag
 * (house rules, not an amenity slug), so no allowlist carries them.
 */
export const PET_TERMS: Readonly<Record<GlossaryLocale, readonly string[]>> = {
    es: ['mascotas', 'mascota', 'perro', 'perros', 'gato', 'pet friendly', 'acepta mascotas'],
    en: ['pets', 'pet', 'dog', 'dogs', 'cat', 'pet friendly', 'pets allowed'],
    pt: ['animais', 'pets', 'cachorro', 'cachorros', 'pet friendly', 'aceita animais']
};

/**
 * Amenity slug → boolean shortcut slot that the same concept also fills.
 * Mirrors the slots in the extraction prompt (`hasPool`, `hasWifi`,
 * `hasParking`); `allowsPets` is handled by {@link PET_TERMS}.
 */
const AMENITY_BOOLEAN_SLOT: Readonly<Record<string, string>> = {
    pool: 'hasPool',
    wifi: 'hasWifi',
    parking: 'hasParking'
};

/**
 * Lower-cased key of the i18n label for a type, e.g. `COUNTRY_HOUSE` ->
 * `accommodations.types.country_house`.
 */
function typeLabelKey(type: AccommodationTypeEnum): string {
    return `accommodations.types.${type.toLowerCase()}`;
}

/**
 * Collects every distinct word that names a type: the i18n label in each
 * locale plus the colloquial synonyms.
 *
 * @param params.type - The accommodation type.
 * @returns De-duplicated, lower-cased words, label words first.
 */
export function getAccommodationTypeTerms({
    type
}: {
    readonly type: AccommodationTypeEnum;
}): readonly string[] {
    const words: string[] = [];
    for (const locale of GLOSSARY_LOCALES) {
        const label = trans[locale]?.[typeLabelKey(type)];
        if (typeof label === 'string' && label.trim() !== '') words.push(label);
    }
    for (const locale of GLOSSARY_LOCALES) {
        words.push(...ACCOMMODATION_TYPE_SYNONYMS[type][locale]);
    }
    return [...new Set(words.map((word) => word.trim().toLowerCase()))];
}

/**
 * Groups an allowlist (`term -> slug`) across all locales into `slug -> terms`.
 *
 * @param params.allowlist - Per-locale term dictionaries.
 * @returns Map from slug to its de-duplicated terms, in first-seen order.
 */
function groupTermsBySlug({
    allowlist
}: {
    readonly allowlist: Readonly<Record<string, Readonly<Record<string, string>>>>;
}): ReadonlyMap<string, readonly string[]> {
    const grouped = new Map<string, Set<string>>();
    for (const locale of GLOSSARY_LOCALES) {
        for (const [term, slug] of Object.entries(allowlist[locale] ?? {})) {
            const terms = grouped.get(slug) ?? new Set<string>();
            terms.add(term.trim().toLowerCase());
            grouped.set(slug, terms);
        }
    }
    return new Map([...grouped].map(([slug, terms]) => [slug, [...terms]]));
}

/**
 * Renders the glossary block that is injected into the per-request prompt.
 *
 * Lists, for every accommodation type, amenity and feature, the words users
 * use for it in es/en/pt, and tells the model to resolve a word through the
 * glossary instead of guessing, and to prefer the most specific match
 * ("casa quinta" is `COUNTRY_HOUSE`, never `HOUSE`).
 *
 * @param params.multiUnitAvailable - Whether the public can find a complex or hotel. When it
 *   can, the {@link COMPLEX_TERMS} are not listed as a type. Defaults to `false`.
 * @returns The glossary as one multi-line string.
 *
 * @example
 * buildSearchGlossary().includes('COUNTRY_HOUSE: casa quinta'); // true
 */
export function buildSearchGlossary({
    multiUnitAvailable = false
}: {
    readonly multiUnitAvailable?: boolean;
} = {}): string {
    const familyTerms = new Set(
        multiUnitAvailable ? GLOSSARY_LOCALES.flatMap((locale) => COMPLEX_TERMS[locale]) : []
    );
    const typeLines = Object.values(AccommodationTypeEnum).map((type) => {
        const terms = getAccommodationTypeTerms({ type }).filter((term) => !familyTerms.has(term));
        return `  ${type}: ${terms.join(', ')}`;
    });

    const amenityLines = [...groupTermsBySlug({ allowlist: AMENITY_ALLOWLIST })].map(
        ([slug, terms]) => {
            const slot = AMENITY_BOOLEAN_SLOT[slug];
            const suffix = slot === undefined ? '' : ` [also set ${slot}=true]`;
            return `  ${slug}${suffix}: ${terms.join(', ')}`;
        }
    );

    const petTerms = [...new Set(GLOSSARY_LOCALES.flatMap((locale) => PET_TERMS[locale]))];
    const featureLines = [...groupTermsBySlug({ allowlist: FEATURE_ALLOWLIST })].map(
        ([slug, terms]) => `  ${slug}: ${terms.join(', ')}`
    );

    return [
        'SYNONYM GLOSSARY (HOW TO READ THE USER\'S WORDS — resolve every word through this list instead of guessing from its English meaning; a user word means exactly the value it is listed under; when several entries could match, choose the MOST SPECIFIC one: "casa quinta" is COUNTRY_HOUSE, never HOUSE; use HOUSE only for a plain "casa"/"house"/"home"):',
        'Accommodation types (entities.accommodationType = the value before the colon):',
        ...typeLines,
        'Amenities (entities.amenitySlugs = the slug before the colon; the slug must also be in the allowed amenity slugs above):',
        ...amenityLines,
        `Pets (entities.allowsPets = true): ${petTerms.join(', ')}`,
        'Features (entities.featureSlugs = the slug before the colon; the slug must also be in the allowed feature slugs above):',
        ...featureLines
    ].join('\n');
}
