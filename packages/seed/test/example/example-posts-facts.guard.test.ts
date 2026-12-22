// turbo-inputs: package-internal (src/data/post lives in packages/seed)
/**
 * Guard for HOS-3193: the demo post baselines (`src/data/post/`) must not bring back the false
 * claims that HOS-3187 and HOS-3193 removed, nor describe a locality as «pueblo/pueblito»
 * (owner rule: only inside a proper name).
 *
 * The «pueblo» check is a word match on every string of the fixture, with the proper names
 * and the people-meaning uses masked out first. A new exception must be added to `ALLOWED`
 * explicitly, with its reason, never by loosening the pattern.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const POSTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/data/post');

/** False or unsourced claims that must never come back, with where each one was removed. */
const FORBIDDEN_CLAIMS: readonly { readonly claim: RegExp; readonly reason: string }[] = [
    { claim: /capital de la Confederación/iu, reason: 'the capital was Paraná (HOS-3193)' },
    { claim: /Festival Nacional de la Citricultura/iu, reason: 'it is a Fiesta (HOS-3193)' },
    { claim: /Festival de la Citricultura/iu, reason: 'it is a Fiesta (HOS-3193)' },
    { claim: /15\.000 visitantes/iu, reason: 'unsourced figure (HOS-3193)' },
    { claim: /1\.000 corredores/iu, reason: 'unsourced figure (HOS-3193)' },
    { claim: /ch[aá]rter/iu, reason: 'unsourced charter flights (HOS-3193)' },
    { claim: /segunda (?:universidad )?más antigua/iu, reason: 'unsourced (HOS-3193)' },
    { claim: /Bien Industrial de la Nación/iu, reason: 'owner name, 0235 (HOS-3187)' }
];

/** «pueblo/pueblito» in any inflection, as a whole word. */
const LOCALITY_WORD = /(?<!\p{L})puebl(?:o|os|ito|itos|ita|itas)(?!\p{L})/giu;

/** Exact phrases kept on purpose, with the reason each one stays. */
const ALLOWED: readonly { readonly phrase: string; readonly reason: string }[] = [
    { phrase: 'Pueblo Liebig', reason: 'official locality name' },
    { phrase: 'pueblo liebig', reason: 'SEO keyword spelling of the locality name' },
    { phrase: 'Balneario Pueblo Belgrano', reason: 'name of a beach in Gualeguaychú' },
    { phrase: 'Club Pueblo Nuevo', reason: 'name of the club behind a comparsa' },
    { phrase: 'pueblos originarios', reason: 'indigenous peoples, not a locality' },
    { phrase: 'Festividades que mueven al pueblo', reason: 'the people, not a locality' }
];

/** Every string value of a JSON document, with its path. */
function stringLeaves(node: unknown, at: string): (readonly [string, string])[] {
    if (typeof node === 'string') return [[at, node]];
    if (Array.isArray(node)) return node.flatMap((item, i) => stringLeaves(item, `${at}[${i}]`));
    if (node !== null && typeof node === 'object') {
        return Object.entries(node).flatMap(([key, value]) =>
            stringLeaves(value, at ? `${at}.${key}` : key)
        );
    }
    return [];
}

/** Every string of every demo post fixture, keyed by `file:path`. */
function postTexts(): (readonly [string, string])[] {
    return readdirSync(POSTS_DIR)
        .filter((file) => file.endsWith('.json'))
        .flatMap((file) =>
            stringLeaves(JSON.parse(readFileSync(path.join(POSTS_DIR, file), 'utf-8')), '').map(
                ([at, text]) => [`${file}:${at}`, text] as const
            )
        );
}

/** Returns every locality «pueblo» left once the allowed phrases are masked out. */
function findLocalityPueblo({ text }: { readonly text: string }): string[] {
    const masked = ALLOWED.reduce(
        (value, { phrase }) => value.split(phrase).join(' '.repeat(phrase.length)),
        text
    );
    return [...masked.matchAll(LOCALITY_WORD)].map((match) =>
        text.slice(Math.max(0, match.index - 40), match.index + match[0].length + 40)
    );
}

describe('HOS-3193 demo post baselines', () => {
    it('scans every demo post fixture', () => {
        // Arrange
        const files = new Set(postTexts().map(([key]) => key.split(':')[0]));
        const onDisk = readdirSync(POSTS_DIR).filter((file) => file.endsWith('.json'));

        // Assert: every fixture yields text, and the 18 known posts are still there.
        expect([...files].sort()).toEqual(onDisk.sort());
        expect(files.size).toBeGreaterThanOrEqual(18);
    });

    it.each(FORBIDDEN_CLAIMS)('never contains $claim ($reason)', ({ claim }) => {
        // Arrange
        const offenders = postTexts()
            .filter(([, text]) => claim.test(text))
            .map(([key]) => key);

        // Assert
        expect(offenders).toEqual([]);
    });

    it('never uses «pueblo/pueblito» for a locality', () => {
        // Arrange
        const offenders = postTexts().flatMap(([key, text]) =>
            findLocalityPueblo({ text }).map((context) => `${key}: …${context}…`)
        );

        // Assert
        expect(offenders).toEqual([]);
    });

    it('still catches the rejected words, so the masks cannot hide them', () => {
        // Assert
        expect(
            findLocalityPueblo({ text: 'Un pueblito, dos pueblos y Pueblos chicos.' })
        ).toHaveLength(3);
        expect(findLocalityPueblo({ text: 'El Pueblo conserva sus fachadas.' })).toHaveLength(1);
        expect(findLocalityPueblo({ text: 'pueblos-museo' })).toHaveLength(1);
        expect(findLocalityPueblo({ text: 'Pueblo Liebig y los pueblos originarios' })).toEqual([]);
    });
});
