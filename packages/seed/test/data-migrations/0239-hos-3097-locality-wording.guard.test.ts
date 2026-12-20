/**
 * Guard for the HOS-3097 owner review (R2): the translated payload must not describe a
 * locality as «pueblo/pueblito» (es), «povoado/vila/aldeia» (pt) or «village» (en), and
 * neither may the Spanish SEO overrides of the destinations in scope.
 *
 * Proper names and people-meaning uses are kept on purpose and listed below. A new
 * exception must be added here explicitly, with its reason, never by loosening a pattern.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { translationPayload } from '../../src/data-migrations/0239-hos-3097-translations';

type Locale = 'es' | 'pt' | 'en';

/** Words that describe a locality in a register the owner rejected. */
const FORBIDDEN: Readonly<Record<Locale, RegExp>> = {
    es: /\b(?:pueblos?|pueblit[oa]s?|pueblerin[oa]s?)\b/giu,
    pt: /\b(?:povoad[oa]s?|vilas?|vilarejos?|aldeias?|pueblos?|pueblit[oa]s?)\b/giu,
    en: /\b(?:villages?|hamlets?|pueblos?)\b/giu
};

/** Exact phrases kept on purpose, with the reason each one stays. */
const ALLOWED: Readonly<Record<Locale, readonly { phrase: string; reason: string }[]>> = {
    es: [
        { phrase: 'Pueblo Liebig', reason: 'official locality name' },
        { phrase: 'Pueblo General Belgrano', reason: 'official municipality name' },
        { phrase: 'pueblos originarios', reason: 'people, not a locality' }
    ],
    pt: [
        { phrase: 'Pueblo Liebig', reason: 'official locality name' },
        { phrase: 'Pueblo General Belgrano', reason: 'official municipality name' },
        {
            phrase: 'as três vilas históricas',
            reason: 'colonial «villa» rank of Rocamora’s 1783 foundations (es: «villas»)'
        },
        {
            phrase: 'uma das primeiras vilas',
            reason: 'colonial «villa» rank of Rocamora’s 1783 foundations (es: «villas»)'
        }
    ],
    en: [
        { phrase: 'Pueblo Liebig', reason: 'official locality name' },
        { phrase: 'Pueblo General Belgrano', reason: 'official municipality name' },
        { phrase: 'Best Tourism Villages', reason: 'name of the UN Tourism programme' }
    ]
};

type Localized = Readonly<Record<Locale, string>>;

function payloadTexts(): readonly (readonly [string, Localized])[] {
    const texts: (readonly [string, Localized])[] = [];
    for (const item of translationPayload.destinations) {
        texts.push([`destination/${item.slug}/summary`, item.summary]);
        texts.push([`destination/${item.slug}/description`, item.description]);
        for (const faq of item.faqs) {
            texts.push([`destination/${item.slug}/faqs[${faq.index}].question`, faq.question]);
            texts.push([`destination/${item.slug}/faqs[${faq.index}].answer`, faq.answer]);
        }
    }
    for (const item of translationPayload.posts) {
        for (const field of ['title', 'summary', 'content'] as const) {
            texts.push([`post/${item.slug}/${field}`, item[field]]);
        }
    }
    for (const item of translationPayload.events) {
        for (const field of ['name', 'summary', 'description'] as const) {
            texts.push([`event/${item.slug}/${field}`, item[field]]);
        }
    }
    return texts;
}

/** Spanish SEO overrides (title, description, legacy keywords) of every destination in scope. */
function seoTexts(): readonly (readonly [string, string])[] {
    return translationPayload.destinations.flatMap(({ seedKey, slug }) => {
        const { seo } = JSON.parse(
            readFileSync(resolve(__dirname, `../../src/data/destination/${seedKey}.json`), 'utf8')
        ) as { readonly seo?: Readonly<Record<string, unknown>> };
        return (['title', 'description', 'keywords'] as const).flatMap((key) => {
            const value = seo?.[key];
            const text = Array.isArray(value) ? value.join(' | ') : value;
            return typeof text === 'string'
                ? [[`destination/${slug}/seo.${key}`, text] as const]
                : [];
        });
    });
}

/** Returns every forbidden word left once the allowed phrases are masked out. */
function findForbidden({ locale, text }: { readonly locale: Locale; readonly text: string }) {
    const masked = ALLOWED[locale].reduce(
        (value, { phrase }) => value.split(phrase).join(' '.repeat(phrase.length)),
        text
    );
    return [...masked.matchAll(FORBIDDEN[locale])].map((match) =>
        text.slice(Math.max(0, match.index - 40), match.index + match[0].length + 40)
    );
}

describe('0239 HOS-3097 payload: no «pueblo/povoado/village» describing a locality', () => {
    it('scans every item of the measured scope', () => {
        expect(payloadTexts().length).toBe(29 * 2 + 146 * 2 + 5 * 3 + 16 * 3);
    });

    it.each(['es', 'pt', 'en'] as const)('has no forbidden locality wording in %s', (locale) => {
        // Arrange
        const offenders = payloadTexts().flatMap(([key, value]) =>
            findForbidden({ locale, text: value[locale] }).map((context) => `${key}: …${context}…`)
        );

        // Assert
        expect(offenders).toEqual([]);
    });

    it('still catches the rejected words, so the masks cannot hide them', () => {
        expect(findForbidden({ locale: 'es', text: 'Un pueblito y un pueblo.' })).toHaveLength(2);
        expect(
            findForbidden({ locale: 'pt', text: 'Um povoado, uma vila e aldeias.' })
        ).toHaveLength(3);
        expect(findForbidden({ locale: 'en', text: 'A small village.' })).toHaveLength(1);
        expect(findForbidden({ locale: 'en', text: 'Best Tourism Villages' })).toEqual([]);
    });

    it('has no forbidden locality wording in the Spanish SEO overrides of the scope', () => {
        // Arrange: seo.title, seo.description and legacy seo.keywords of the 29 destinations.
        const texts = seoTexts();
        const offenders = texts.flatMap(([key, text]) =>
            findForbidden({ locale: 'es', text }).map((context) => `${key}: …${context}…`)
        );

        // Assert
        expect(texts.length).toBeGreaterThanOrEqual(29 * 2);
        expect(offenders).toEqual([]);
    });
});
