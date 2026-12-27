/**
 * Deterministic guard of the rental types, and the key word of a turn (HOS-4510).
 *
 * The model mapped «kayak al atardecer en el río» to `KAYAK_RENTAL`, which
 * answered zero while a published kayak outing existed. Owner decision: a
 * rental type applies only when the user asks to rent. The prompt asks for that
 * too, but this check is what guarantees it, whatever the model answers.
 *
 * The same key word is what the broader retry of an empty search looks for.
 *
 * @module apps/api/routes/ai/protected/listing-search/listing-search.rental-guard
 */

import { toWords } from './listing-search.named-features.js';

/** A normalized (accent-free) word that asks to rent, in es / en / pt. */
const RENT_WORD =
    /^(?:alquil\p{L}*|arri?end\p{L}*|rent(?:a|ar|al|als|ing|ed)?|hire|hiring|alug\p{L}*|locacao|locadora)$/u;

/**
 * Words that never identify a listing by name: articles, verbs of wanting,
 * generic outing nouns, price and time words. Accent-free, lower-case.
 */
const NON_KEY_WORDS: ReadonlySet<string> = new Set(
    (
        'a al algo alguna algun apto aptos aca alla ahi bien bueno buena barato barata con como cual ' +
        'cerca de del donde dia dias el en es esta este economico economica hacer hasta hay ir la las ' +
        'lo los lugar lugares me menos mas mil muy mi noche o para pero pesos por que quiero busco ' +
        'buscamos queremos quisiera salir salida sea ser sin su sus tarde manana atardecer amanecer ' +
        'un una unas unos ver y paseo paseos excursion excursiones actividad actividades experiencia ' +
        'experiencias tour tours recorrido visita comer tomar tomar puntuado puntuada rio gluten tacc ' +
        'lactosa vegano vegana vegetariano vegetariana ' +
        'an and at by do for from go i in is it me my near of on or some something the to want with ' +
        'where activity activities trip trips ride outing experience place places looking river eat ' +
        'drink cheap under up ' +
        'um uma uns umas eu onde para com sem em no na do da dos das ou algum alguma quero procuro ' +
        'passeio passeios excursao atividade experiencia lugar fazer sair comer beber barato rio ' +
        'por entardecer'
    ).split(' ')
);

/**
 * Whether a type is a rental one.
 *
 * @param type - A venue or experience type value.
 * @returns `true` for any `*_RENTAL` value.
 */
export function isRentalType(type: string): boolean {
    return type.endsWith('_RENTAL');
}

/**
 * Whether any user message asks to rent something.
 *
 * @param userTexts - What the user wrote.
 * @returns `true` when a rent word appears.
 */
export function asksToRent(userTexts: readonly string[]): boolean {
    return userTexts.some((text) =>
        toWords(text)
            .split(' ')
            .some((word) => RENT_WORD.test(word))
    );
}

/** Input of {@link pickActivityWord}. */
export interface PickActivityWordInput {
    /** What the user wrote, oldest first. */
    readonly userTexts: readonly string[];
    /** City the turn filters by; its words are not an activity. */
    readonly city?: string;
    /** Whether a word is already covered by an applied filter. */
    readonly isCovered?: (word: string) => boolean;
}

/**
 * Picks the one word that says what the user is after. The list endpoints match
 * `q` as a single substring of the name, so one word is all that can be used.
 * Newest message first; the word keeps its accents, as the name match does.
 *
 * @param input - See {@link PickActivityWordInput}.
 * @returns The word, or `undefined` when the user named nothing specific.
 */
export function pickActivityWord(input: PickActivityWordInput): string | undefined {
    const cityWords = new Set(toWords(input.city ?? '').split(' '));
    for (const text of [...input.userTexts].reverse()) {
        const word = text
            .normalize('NFC')
            .toLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .find((candidate) => {
                const plain = toWords(candidate);
                return (
                    plain.length >= 3 &&
                    !/\p{N}/u.test(plain) &&
                    !NON_KEY_WORDS.has(plain) &&
                    !RENT_WORD.test(plain) &&
                    !cityWords.has(plain) &&
                    input.isCovered?.(candidate) !== true
                );
            });
        if (word !== undefined) return word;
    }
    return undefined;
}
