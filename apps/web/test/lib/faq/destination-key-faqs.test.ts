import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DetailFaq } from '@/data/types';
import { faqsInPageLanguage } from '@/lib/api/transforms';
import {
    buildDestinationFaqSections,
    selectDestinationKeyFaqs
} from '@/lib/faq/destination-key-faqs';

function faq(question: string, extra: Partial<DetailFaq> = {}): DetailFaq {
    return { id: question, question, answer: 'An answer', category: null, ...extra };
}

describe('destination key FAQs', () => {
    it.each([
        [
            'es',
            '¿CÓMO se llega a Colón?',
            '¿Qué se puede hacer allí?',
            '¿Cuándo conviene visitar Colón?'
        ],
        ['en', 'How do I get to Colón?', 'What can I do there?', 'When should I visit Colón?'],
        [
            'pt',
            'Como chegar a Colón?',
            'O que posso fazer por lá?',
            'Qual é a melhor época para visitar?'
        ]
    ] as const)('prioritizes the three topics in %s', (locale, access, activities, season) => {
        const faqs = [faq('Parking?'), faq(season), faq(activities), faq(access)];

        const { keyFaqs } = selectDestinationKeyFaqs({ faqs, locale });

        expect(keyFaqs.map(({ question }) => question)).toEqual([access, activities, season]);
    });

    it('leaves the key questions out of the list below and keeps them all in structured data', () => {
        const faqs = [faq('One?'), faq('Two?'), faq('Three?'), faq('Four?'), faq('ONE')];

        const { remainingFaqs } = selectDestinationKeyFaqs({ faqs, locale: 'es' });

        expect(remainingFaqs.map(({ question }) => question)).toEqual(['Four?']);
        expect(buildDestinationFaqSections({ faqs }).sections).toHaveLength(4);
    });

    it('uses category and within-category accordion order for the fallback', () => {
        const faqs = [
            faq('One?'),
            faq('Two?', { category: 'B' }),
            faq('Three?', { category: 'A' }),
            faq('Four?', { category: 'A' })
        ];

        const { keyFaqs } = selectDestinationKeyFaqs({ faqs, locale: 'es' });

        expect(keyFaqs.map(({ question }) => question)).toEqual(['Three?', 'Four?', 'Two?']);
    });

    it('picks one per topic before filling from accordion order, without repeating a question', () => {
        const faqs = [
            faq('Services?'),
            faq('How do I get there?'),
            faq('HOW DO I GET THERE'),
            faq('How can I get there by car?'),
            faq('Things to do?')
        ];

        const { keyFaqs } = selectDestinationKeyFaqs({ faqs, locale: 'en' });

        expect(keyFaqs.map(({ question }) => question)).toEqual([
            'How do I get there?',
            'Things to do?',
            'Services?'
        ]);
    });

    it.each(['en', 'pt'] as const)('excludes Spanish fallback before selecting in %s', (locale) => {
        const translated = faq('Translated question?', { resolvedLocale: locale });
        const faqs = faqsInPageLanguage(
            [faq('¿Cómo llegar?', { resolvedLocale: 'es' }), translated],
            locale
        );

        expect(selectDestinationKeyFaqs({ faqs, locale }).keyFaqs).toEqual([translated]);
        expect(selectDestinationKeyFaqs({ faqs: [], locale }).keyFaqs).toEqual([]);
    });

    it('keeps all distinct questions for structured data, including those outside the excerpt', () => {
        const faqs = [
            faq('¿Cómo llegar?'),
            faq('  COMO  LLEGAR ', { answer: 'Duplicate' }),
            faq('¿Qué hacer?'),
            faq('¿Mejor época?'),
            faq('¿Dónde dormir?')
        ];

        const { sections } = buildDestinationFaqSections({ faqs });

        expect(sections).toEqual(
            [faqs[0], ...faqs.slice(2)].map(({ question, answer }) => ({
                heading: question,
                body: answer
            }))
        );
    });

    it('wires a single FAQPage from the complete filtered set and puts open answers above the hero', () => {
        const page = readFileSync(
            new URL('../../../src/pages/[lang]/destinos/[...path].astro', import.meta.url),
            'utf8'
        );
        const block = readFileSync(
            new URL(
                '../../../src/components/destination/DestinationKeyFaqs.astro',
                import.meta.url
            ),
            'utf8'
        );

        expect(page.match(/<FAQPageJsonLd\b/g)).toHaveLength(1);
        expect(page).toContain('buildDestinationFaqSections({ faqs })');
        expect(page).toContain('sections={faqSections}');
        expect(page).toContain('selectDestinationKeyFaqs({ faqs, locale })');
        expect(page).toMatch(
            /<\/Fragment>\s*<div class="dest-detail">\s*\{keyFaqs\.length > 0 && <DestinationKeyFaqs faqs=\{keyFaqs\} locale=\{locale\} \/>\}\s*<!-- Hero -->/
        );
        expect(page).toContain('<DestinationFaqAccordion faqs={remainingFaqs} lang={locale} />');
        expect(block).toContain('<dd>{answer}</dd>');
        expect(block).not.toMatch(/<details|JsonLd|application\/ld\+json/);
    });
});
