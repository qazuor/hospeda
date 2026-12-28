import type { DetailFaq } from '@/data/types';
import type { SupportedLocale } from '@/lib/i18n';
import { groupDetailFaqs } from './groups';

/** Localized question phrases, grouped in priority order: access, activities, season. */
const KEYWORDS = {
    es: [
        ['como llegar', 'como se llega', 'como llego'],
        [
            'que hacer',
            'que se puede hacer',
            'actividades',
            'que se puede visitar',
            'lugares historicos'
        ],
        ['mejor epoca', 'conviene visitar', 'conviene viajar', 'mejor visitar']
    ],
    en: [
        ['how to get', 'how do i get', 'how can i get', 'how do you get'],
        [
            'what to do',
            'things to do',
            'what can i do',
            'what can you do',
            'activities',
            'what can i visit'
        ],
        ['best time', 'best season', 'when to visit', 'when should i visit']
    ],
    pt: [
        ['como chegar', 'como se chega', 'como chego'],
        ['o que fazer', 'o que se pode fazer', 'o que posso fazer', 'atividades', 'o que visitar'],
        ['melhor epoca', 'melhor periodo', 'quando visitar', 'melhor momento']
    ]
} as const satisfies Record<SupportedLocale, readonly (readonly string[])[]>;

function normalizeQuestion(question: string): string {
    return question
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

/** Selects up to three already localized FAQs. One per preferred topic first,
 * then fills vacant slots in accordion order (also the tie-breaker per topic).
 * Repeated questions do not take a second slot. A single eligible FAQ is kept.
 */
export function selectDestinationKeyFaqs({
    faqs,
    locale
}: {
    readonly faqs: readonly DetailFaq[];
    readonly locale: SupportedLocale;
}) {
    const { groups } = groupDetailFaqs({ faqs, locale });
    const questions = new Map<string, DetailFaq>();
    for (const faq of groups.flatMap(({ items }) => items)) {
        const key = normalizeQuestion(faq.question);
        if (!questions.has(key)) questions.set(key, faq);
    }

    const selected = new Set<DetailFaq>();
    for (const phrases of KEYWORDS[locale]) {
        for (const [question, faq] of questions) {
            if (
                !selected.has(faq) &&
                phrases.some((phrase) => ` ${question} `.includes(` ${phrase} `))
            ) {
                selected.add(faq);
                break;
            }
        }
    }
    for (const faq of questions.values()) {
        if (selected.size === 3) break;
        selected.add(faq);
    }
    // The rest of the page lists only what the key block did not already print.
    const shown = new Set([...selected].map((faq) => normalizeQuestion(faq.question)));
    return {
        keyFaqs: [...selected],
        remainingFaqs: faqs.filter((faq) => !shown.has(normalizeQuestion(faq.question)))
    };
}

/** Builds structured-data sections from all visible FAQs, keeping the first answer per question. */
export function buildDestinationFaqSections({ faqs }: { readonly faqs: readonly DetailFaq[] }) {
    const seen = new Set<string>();
    const sections = [];
    for (const { question, answer } of faqs) {
        const key = normalizeQuestion(question);
        if (seen.has(key)) continue;
        seen.add(key);
        sections.push({ heading: question, body: answer });
    }
    return { sections };
}
