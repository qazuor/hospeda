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

import { ExperienceTypeEnum } from '@repo/schemas';
import { toWords } from './listing-search.named-features.js';
import { NON_KEY_WORDS } from './listing-search.stopwords.js';

/** A normalized (accent-free) word that asks to rent, in es / en / pt. */
const RENT_WORD =
    /^(?:alquil\p{L}*|arri?end\p{L}*|rent(?:a|ar|al|als|ing|ed|o|amos|acar)?|hire|hired|hiring|alug\p{L}*|locacao|locadora)$/u;

/**
 * The word a listing of each rental type carries in its name. One word per
 * type, not per locale: `q` matches `experiences.name`, a single Spanish
 * column, so a translated word («caiaque», «car») would match nothing.
 */
const RENTAL_KEY_WORDS: Readonly<Partial<Record<string, string>>> = {
    [ExperienceTypeEnum.KAYAK_RENTAL]: 'kayak',
    [ExperienceTypeEnum.BIKE_RENTAL]: 'bici',
    [ExperienceTypeEnum.CAR_RENTAL]: 'auto',
    [ExperienceTypeEnum.QUAD_RENTAL]: 'cuatri'
};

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
 * The name word of a rental type.
 *
 * @param type - An experience type value, if any.
 * @returns The word, or `undefined` for a type that is not a rental.
 */
export function rentalKeyWord(type: string | undefined): string | undefined {
    return type !== undefined && Object.hasOwn(RENTAL_KEY_WORDS, type)
        ? RENTAL_KEY_WORDS[type]
        : undefined;
}

/**
 * Whether any of the texts asks to rent something.
 *
 * @param userTexts - The messages to check.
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

/** `kayaks` → `kayak`. The cut word is still a substring of the plural name. */
function singular(word: string): string {
    return word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word;
}

/**
 * Picks the one word that says what the user is after. The list endpoints match
 * `q` as a single substring of the name, so one word is all that can be used.
 * Newest text first; the word keeps its accents, as the name match does.
 *
 * @param input - See {@link PickActivityWordInput}.
 * @returns The word, in singular, or `undefined` when nothing specific was named.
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
                    !NON_KEY_WORDS.has(singular(plain)) &&
                    !RENT_WORD.test(plain) &&
                    !cityWords.has(plain) &&
                    input.isCovered?.(candidate) !== true
                );
            });
        if (word !== undefined) return singular(word);
    }
    return undefined;
}
