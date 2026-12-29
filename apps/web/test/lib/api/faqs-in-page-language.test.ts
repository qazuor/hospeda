/**
 * @file faqs-in-page-language.test.ts
 * @description HOS-616: a destination FAQ with no translation for the active
 * locale falls back to its Spanish source, so `/en` and `/pt` rendered a
 * Spanish block inside an otherwise translated page. `faqsInPageLanguage`
 * drops those; this asserts it drops exactly those and nothing else.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { faqsInPageLanguage } from '../../../src/lib/api/transforms';

const faq = (id: string, resolvedLocale: 'es' | 'en' | 'pt') => ({
    id,
    question: `q-${id}`,
    answer: `a-${id}`,
    category: null,
    resolvedLocale
});

describe('faqsInPageLanguage (HOS-616)', () => {
    it('hides nothing under /es — the legacy columns ARE the Spanish source', () => {
        const faqs = [faq('1', 'es'), faq('2', 'es'), faq('3', 'es')];
        expect(faqsInPageLanguage(faqs, 'es')).toHaveLength(3);
    });

    it('hides the untranslated ones under /en, keeping the translated ones', () => {
        const faqs = [faq('translated', 'en'), faq('untranslated', 'es')];
        const kept = faqsInPageLanguage(faqs, 'en');
        expect(kept.map((f) => f.id)).toEqual(['translated']);
    });

    it('hides a Portuguese FAQ under /en — the rule is equality, not "not Spanish"', () => {
        const faqs = [faq('portuguese', 'pt')];
        expect(faqsInPageLanguage(faqs, 'en')).toHaveLength(0);
    });

    it('hides a half-translated pair, which mapDetailFaqs reports as es', () => {
        // mapDetailFaqs sets resolvedLocale to 'es' when question and answer
        // disagree, so a pair with only its question translated arrives here
        // marked Spanish and must not survive into /pt.
        expect(faqsInPageLanguage([faq('mixed', 'es')], 'pt')).toHaveLength(0);
    });

    it('counts a FAQ without resolvedLocale as Spanish (HOS-3081)', () => {
        // The standalone FAQ endpoints return the plain Spanish columns, which
        // the venue page maps without a resolvedLocale.
        const legacy = { id: 'legacy', question: 'P', answer: 'R', category: null };
        expect(faqsInPageLanguage([legacy], 'es')).toHaveLength(1);
        expect(faqsInPageLanguage([legacy], 'en')).toHaveLength(0);
    });

    it.each([
        [
            'alojamientos/[slug].astro',
            'const pageFaqs = faqsInPageLanguage(accommodation.faqs, locale);'
        ],
        ['comer-y-salir/[slug].astro', 'const faqs = faqsInPageLanguage(loadedFaqs, locale);'],
        ['experiencias/[slug].astro', 'const faqs = faqsInPageLanguage(secondary.faqs, locale);']
    ])('is WIRED into %s too: one FAQ criterion for every page (HOS-3081)', (page, line) => {
        const source = readFileSync(
            resolve(__dirname, `../../../src/pages/[lang]/${page}`),
            'utf8'
        );
        expect(source).toContain(line);
    });

    /**
     * HOS-3081 review (mutation M6): filtering for the JSON-LD and the slot
     * visibility is not enough if the accordion still receives the raw list.
     * Per page: the raw list has exactly one consumer (the filter), and every
     * FAQ renderer receives the filtered variable. With a mixed list the
     * accordion therefore gets only the page-language FAQs (asserted below).
     */
    it.each([
        {
            page: 'alojamientos/[slug].astro',
            raw: /accommodation\.faqs\b/g,
            rawCount: 1,
            renderer: '<FaqAccordion faqs={pageFaqs} lang={locale} />'
        },
        {
            page: 'comer-y-salir/[slug].astro',
            // Declaration + the filter call.
            raw: /\bloadedFaqs\b/g,
            rawCount: 2,
            renderer: '{ Component: FaqAccordion, props: { faqs, lang: locale } }'
        },
        {
            page: 'experiencias/[slug].astro',
            raw: /secondary\.faqs\b/g,
            rawCount: 1,
            renderer: '<ExperienceFaqs faqs={faqs} locale={locale} />'
        },
        {
            page: 'destinos/[...path].astro',
            raw: /dest\.faqs\b/g,
            rawCount: 1,
            renderer: '<DestinationFaqAccordion faqs={remainingFaqs} lang={locale} />'
        }
    ])('$page: the accordion receives the filtered list, never the raw one', ({
        page,
        raw,
        rawCount,
        renderer
    }) => {
        const source = readFileSync(
            resolve(__dirname, `../../../src/pages/[lang]/${page}`),
            'utf8'
        );
        expect(source.match(raw)?.length ?? 0).toBe(rawCount);
        expect(source).toContain(renderer);
    });

    it('with a mixed list, the accordion list holds only the page-language FAQs', () => {
        // Arrange: what a half-translated listing sends to /en.
        const mixed = [faq('en-1', 'en'), faq('es-1', 'es'), faq('pt-1', 'pt'), faq('en-2', 'en')];

        // Act: the exact expression the pages hand to their accordion.
        const accordionFaqs = faqsInPageLanguage(mixed, 'en');

        // Assert
        expect(accordionFaqs.map((f) => f.id)).toEqual(['en-1', 'en-2']);
        expect(accordionFaqs.every((f) => f.resolvedLocale === 'en')).toBe(true);
    });

    it('returns an empty array rather than throwing when there are no FAQs', () => {
        expect(faqsInPageLanguage([], 'en')).toEqual([]);
    });

    it('is actually WIRED into the destination page, not merely exported', () => {
        // Without this the helper can be silently dropped from the page and
        // every assertion above stays green while /en serves Spanish again.
        const source = readFileSync(
            resolve(__dirname, '../../../src/pages/[lang]/destinos/[...path].astro'),
            'utf8'
        );
        expect(source).toContain(
            'const faqs = faqsInPageLanguage(toDestinationFaqs(dest.faqs, locale), locale);'
        );
    });
});
