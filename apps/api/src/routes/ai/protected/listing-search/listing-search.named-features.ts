/**
 * Deterministic guard of the venue / experience `features` filter (HOS-3256).
 *
 * The model used to infer a feature from a vague request («un paseo en
 * lancha»), no listing had it, and the search answered zero. Owner decision: a
 * feature becomes a filter only when the user names it. The prompt asks for
 * that too, but this check is what guarantees it, whatever the model answers
 * and whatever text the editable prompt row holds.
 *
 * A feature is "named" when one of its terms appears as whole words in a user
 * message: its slug read as words, its i18n label (es/en/pt), its terms in
 * `FEATURE_ALLOWLIST`, or its synonyms below. A feature the list above does not
 * cover in the user's words is dropped, which only widens the results.
 *
 * Two things never count as naming a feature: a context or place word
 * («isla», «termas», «pareja», «familia»), and a word that only repeats the
 * venue / experience type already applied («una parrilla»).
 *
 * @module apps/api/routes/ai/protected/listing-search/listing-search.named-features
 */

import { trans } from '@repo/i18n';
import { ExperienceTypeEnum, VenueTypeEnum } from '@repo/schemas';
import { FEATURE_ALLOWLIST } from '../amenity-allowlist.js';
import { GLOSSARY_LOCALES } from '../search-glossary.js';

/**
 * Words users write for venue / experience features that neither the i18n label
 * nor `FEATURE_ALLOWLIST` carries. Only words that NAME the feature belong
 * here; a mood, a companion or a place that merely suggests it does not.
 */
const LISTING_FEATURE_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
    argentine_cuisine: ['comida argentina'],
    asian_cuisine: ['comida asiática', 'asiático', 'asiática'],
    beginner_friendly: ['principiante', 'beginner', 'iniciante'],
    bilingual_services: ['bilingüe'],
    birdwatching: ['avistaje de aves', 'avistamiento de aves', 'ver aves', 'ver pájaros'],
    couple_suitable: ['apto para parejas'],
    craft_beer: ['cerveza artesanal', 'birra artesanal'],
    dj_sets: ['dj', 'djs'],
    english_guide_available: ['guía en inglés', 'english guide', 'guia em inglês'],
    family_suitable: [
        'apto para familias',
        'apto para toda la familia',
        'para ir en familia',
        'con chicos',
        'con niños'
    ],
    gluten_free_options: [
        'sin tacc',
        'sin gluten',
        'libre de gluten',
        'celíaco',
        'celíaca',
        'gluten free'
    ],
    international_cuisine: ['comida internacional'],
    island_setting: ['en la isla'],
    italian_cuisine: ['comida italiana', 'italiano', 'italiana'],
    kids_menu: ['menú infantil', 'menú para chicos', 'menú para niños'],
    lactose_free_options: [
        'sin lactosa',
        'intolerante a la lactosa',
        'lactose free',
        'sem lactose'
    ],
    mediterranean_cuisine: ['comida mediterránea', 'mediterráneo', 'mediterránea'],
    nut_free_options: ['sin frutos secos', 'nut free'],
    organic_products: ['orgánico', 'orgánica', 'organic'],
    outdoor_activity: ['al aire libre', 'outdoor', 'ao ar livre'],
    parrilla_cuisine: ['parrilla', 'asado', 'parrillada'],
    peruvian_cuisine: ['comida peruana', 'peruano', 'peruana'],
    portuguese_guide_available: ['guía en portugués', 'guia em português'],
    pregnancy_safe: ['embarazada', 'gestante', 'pregnant'],
    river_access: ['acceso al río', 'bajada al río'],
    river_cuisine: ['comida de río', 'pescado de río'],
    river_view: ['vista al río', 'vistas al río'],
    romantic_ambiance: ['romántico', 'romántica', 'romantic'],
    senior_friendly: ['adultos mayores', 'personas mayores', 'jubilados', 'senior'],
    thermal_waters: ['aguas termales'],
    vegan_options: ['vegano', 'vegana', 'vegan'],
    vegetarian_options: ['vegetariano', 'vegetariana', 'vegetarian']
};

/**
 * `FEATURE_ALLOWLIST` terms too loose for these verticals: «un bar familiar»
 * describes a mood. The accommodation search keeps using them.
 */
const IGNORED_ALLOWLIST_TERMS: ReadonlySet<string> = new Set(['familiar']);

/**
 * The feature that says the same as a venue / experience type. With that type
 * applied, filtering on the feature too only hides listings of the type that
 * did not tick it.
 */
const FEATURE_REPEATING_TYPE: Readonly<Partial<Record<string, string>>> = {
    [VenueTypeEnum.PARRILLA]: 'parrilla_cuisine',
    [VenueTypeEnum.CERVECERIA]: 'craft_beer',
    [ExperienceTypeEnum.BIRD_WATCHING]: 'birdwatching',
    [ExperienceTypeEnum.OUTDOOR_ADVENTURE]: 'outdoor_activity'
};

/**
 * Lower-cased words of a text, without accents or punctuation.
 *
 * @param text - Any user or catalog text.
 * @returns The words, space-separated.
 */
export function toWords(text: string): string {
    return text
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

/** Every term that names a feature. */
function featureTerms(slug: string): readonly string[] {
    const labels = GLOSSARY_LOCALES.map(
        (locale) => trans[locale]?.[`accommodations.featureNames.${slug}`]
    ).filter((label): label is string => typeof label === 'string');
    const allowlisted = GLOSSARY_LOCALES.flatMap((locale) =>
        Object.entries(FEATURE_ALLOWLIST[locale] ?? {})
            .filter(([term, target]) => target === slug && !IGNORED_ALLOWLIST_TERMS.has(term))
            .map(([term]) => term)
    );
    // Own keys only: slugs are admin-editable, and `constructor` or `__proto__`
    // would otherwise read an inherited member.
    const synonyms = Object.hasOwn(LISTING_FEATURE_SYNONYMS, slug)
        ? (LISTING_FEATURE_SYNONYMS[slug] ?? [])
        : [];
    return [slug, ...labels, ...allowlisted, ...synonyms];
}

/** Whether `term` appears in `words` as whole words, plurals included. */
function containsTerm(words: string, term: string): boolean {
    const tokens = toWords(term).split(' ').filter(Boolean);
    if (tokens.length === 0) return false;
    const pattern = tokens.map((token) => `${token}(?:s|es)?`).join(' ');
    return new RegExp(`(?:^| )${pattern}(?: |$)`, 'u').test(words);
}

/** Input of {@link splitNamedFeatureSlugs}. */
export interface SplitNamedFeatureSlugsInput {
    /** Feature slugs the model emitted. */
    readonly slugs: readonly string[];
    /** What the user wrote: the new message and the prior user messages. */
    readonly userTexts: readonly string[];
    /** Features already applied in earlier turns (they passed this guard). */
    readonly carriedSlugs?: readonly string[];
    /** Venue or experience type applied in this turn, if any. */
    readonly appliedType?: string;
}

/** Output of {@link splitNamedFeatureSlugs}. */
export interface SplitNamedFeatureSlugsOutput {
    /** Slugs the user named (or that were already applied). */
    readonly named: readonly string[];
    /** Slugs the model inferred, or that repeat the type; they must not filter. */
    readonly inferred: readonly string[];
}

/**
 * Separates the features the user named from the ones the model inferred.
 *
 * @param input - See {@link SplitNamedFeatureSlugsInput}.
 * @returns See {@link SplitNamedFeatureSlugsOutput}.
 */
export function splitNamedFeatureSlugs(
    input: SplitNamedFeatureSlugsInput
): SplitNamedFeatureSlugsOutput {
    const carried = new Set(input.carriedSlugs ?? []);
    const texts = input.userTexts.map(toWords);
    const repeatsType =
        input.appliedType === undefined ? undefined : FEATURE_REPEATING_TYPE[input.appliedType];
    const named: string[] = [];
    const inferred: string[] = [];
    for (const slug of input.slugs) {
        const isNamed =
            slug !== repeatsType &&
            (carried.has(slug) ||
                featureTerms(slug).some((term) =>
                    texts.some((words) => containsTerm(words, term))
                ));
        (isNamed ? named : inferred).push(slug);
    }
    return { named, inferred };
}
