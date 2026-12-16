/**
 * HOS-962 review round 1, points 3, 4 and 6: the twin follows its HTML page on
 * the signals beyond the payload itself.
 *
 * - a degraded 2xx (the API's `no-store`) is never cached, a normal one is;
 * - a destination with too little content is `noindex`, independently of the
 *   translation rule;
 * - FAQs come from the page's source and obey the agent-channel flag, checked
 *   on payloads shaped by the REAL public response schemas the API answers with.
 */
import {
    AccommodationPublicSchema,
    ExperiencePublicSchema,
    VenueFaqPublicListOutputSchema,
    VenuePublicSchema
} from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/endpoints-slug-redirects', () => ({
    slugRedirectsApi: { resolve: vi.fn() }
}));

vi.mock('@/lib/env', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, getSiteUrl: () => 'https://hospeda.com.ar/', getNoindexHosts: () => '' };
});

import { serveEntityMarkdown } from '@/lib/markdown-export/markdown-response';
import type { MarkdownEntityType } from '@/lib/markdown-export/public-fields';
import { PAYLOADS, SEGMENTS } from './markdown-fixtures';

const DETAIL_CONTROL = 'public, s-maxage=3600, stale-while-revalidate=3600';
const FAQ_ID = (n: number) => `33333333-3333-4333-8333-33333333333${n}`;
const VENUE_ID = '44444444-4444-4444-8444-444444444444';

async function serve({
    entityType,
    data,
    degraded,
    lang = 'es',
    loadSupplement
}: {
    readonly entityType: MarkdownEntityType;
    readonly data: Record<string, unknown>;
    readonly degraded?: true;
    readonly lang?: string;
    readonly loadSupplement?: Parameters<typeof serveEntityMarkdown>[0]['loadSupplement'];
}) {
    const slug = String(data.slug);
    const response = await serveEntityMarkdown({
        entityType,
        lang,
        slug,
        request: new Request(`https://hospeda.com.ar/${lang}/${SEGMENTS[entityType]}/${slug}.md`),
        fetchDetail: async () => ({ ok: true, data, ...(degraded && { degraded }) }),
        loadSupplement
    });
    return { response, body: await response.text() };
}

describe('degraded 200 (point 6)', () => {
    it.each([
        'venue',
        'experience',
        'accommodation'
    ] as const)('a normal %s 200 is cached under the entity tags', async (entityType) => {
        const { response } = await serve({ entityType, data: PAYLOADS[entityType] });

        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe(DETAIL_CONTROL);
        expect(response.headers.get('Cache-Tag')).not.toBeNull();
    });

    it.each([
        'venue',
        'experience',
        'accommodation'
    ] as const)('a degraded %s 200 is served but never cached and carries no tag', async (entityType) => {
        const { response, body } = await serve({
            entityType,
            data: PAYLOADS[entityType],
            degraded: true
        });

        expect(response.status).toBe(200);
        expect(body.length).toBeGreaterThan(0);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(response.headers.get('Cache-Tag')).toBeNull();
    });

    it('a supplement read that failed degrades the twin the same way', async () => {
        const { response } = await serve({
            entityType: 'destination',
            data: PAYLOADS.destination,
            loadSupplement: async () => ({ contentNoindex: false, degraded: true })
        });

        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(response.headers.get('Cache-Tag')).toBeNull();
    });

    it('a supplement loader that throws degrades instead of failing', async () => {
        const { response } = await serve({
            entityType: 'destination',
            data: PAYLOADS.destination,
            loadSupplement: async () => {
                throw new Error('down');
            }
        });

        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
    });
});

describe('destination with too little content (point 3), separate from translation', () => {
    it('a translated Spanish destination with content is indexable', async () => {
        const { response } = await serve({
            entityType: 'destination',
            data: PAYLOADS.destination,
            loadSupplement: async () => ({ contentNoindex: false, degraded: false })
        });

        expect(response.headers.get('X-Robots-Tag')).toBeNull();
    });

    it('a thin Spanish destination is noindex, and stays canonical to itself', async () => {
        const { response } = await serve({
            entityType: 'destination',
            data: PAYLOADS.destination,
            loadSupplement: async () => ({ contentNoindex: true, degraded: false })
        });

        expect(response.headers.get('X-Robots-Tag')).toBe('noindex, follow');
        expect(response.headers.get('Link')).toBe(
            '<https://hospeda.com.ar/es/destinos/colon.md>; rel="canonical"'
        );
        expect(response.headers.get('Cache-Control')).toBe(DETAIL_CONTROL);
    });

    it('a translated /en/ destination with content is indexable; a thin one is not', async () => {
        const rich = await serve({
            entityType: 'destination',
            data: PAYLOADS.destination,
            lang: 'en',
            loadSupplement: async () => ({ contentNoindex: false, degraded: false })
        });
        const thin = await serve({
            entityType: 'destination',
            data: PAYLOADS.destination,
            lang: 'en',
            loadSupplement: async () => ({ contentNoindex: true, degraded: false })
        });

        expect(rich.response.headers.get('X-Robots-Tag')).toBeNull();
        expect(thin.response.headers.get('X-Robots-Tag')).toBe('noindex, follow');
        // Thin is not "untranslated": the canonical stays on the English twin.
        expect(thin.response.headers.get('Link')).toBe(
            '<https://hospeda.com.ar/en/destinos/colon.md>; rel="canonical"'
        );
    });
});

/** Three FAQs, one per agent-channel state: on, off, and absent (pre-flag rows). */
function faqRows() {
    return [
        {
            id: FAQ_ID(1),
            question: 'Pregunta visible',
            answer: 'Respuesta uno, visible',
            category: null,
            isUsableByAi: true
        },
        {
            id: FAQ_ID(2),
            question: 'Pregunta apagada',
            answer: 'Respuesta dos, apagada',
            category: null,
            isUsableByAi: false
        },
        {
            id: FAQ_ID(3),
            question: 'Pregunta sin flag',
            answer: 'Respuesta tres, sin flag',
            category: null
        }
    ];
}

describe('FAQ visibility matrix on the real public response shapes (point 4)', () => {
    it.each([
        ['accommodation', AccommodationPublicSchema],
        ['venue', VenuePublicSchema],
        ['experience', ExperiencePublicSchema]
    ] as const)('%s: the public schema carries the flag, and a FAQ turned off for agents is left out', async (entityType, schema) => {
        // Arrange: the API response schema is what the web receives.
        const { faqs } = schema.pick({ faqs: true }).parse({ faqs: faqRows() });
        expect(faqs?.map((faq) => faq.isUsableByAi)).toEqual([true, false, undefined]);

        // Act
        const { body } = await serve({
            entityType,
            data: { ...PAYLOADS[entityType], faqs }
        });

        // Assert
        expect(body).toContain('### Pregunta visible');
        expect(body).toContain('### Pregunta sin flag');
        expect(body).not.toContain('Pregunta apagada');
        expect(body).not.toContain('Respuesta dos');
    });

    it('venue: FAQs of the dedicated endpoint are rendered when the payload has none, with the same filter', async () => {
        const fetched = VenueFaqPublicListOutputSchema.parse({
            faqs: faqRows().map((faq) => ({ ...faq, venueId: VENUE_ID }))
        }).faqs;
        const fetchFaqs = vi.fn(async () => ({ ok: true, data: fetched }));
        const { createListingFaqSupplement } = await import(
            '@/lib/markdown-export/markdown-supplements'
        );

        const { body } = await serve({
            entityType: 'venue',
            data: { ...PAYLOADS.venue, id: VENUE_ID, faqs: [] },
            loadSupplement: createListingFaqSupplement({ fetchFaqs })
        });

        expect(fetchFaqs).toHaveBeenCalledWith({ id: VENUE_ID });
        expect(body).toMatch(/\{#preguntas-frecuentes\}/);
        expect(body).toContain('### Pregunta visible');
        expect(body).toContain('### Pregunta sin flag');
        expect(body).not.toContain('Pregunta apagada');
    });

    it('venue: the embedded FAQs win over the endpoint, as on the page', async () => {
        const fetchFaqs = vi.fn();
        const { createListingFaqSupplement } = await import(
            '@/lib/markdown-export/markdown-supplements'
        );

        const { body } = await serve({
            entityType: 'venue',
            data: PAYLOADS.venue,
            loadSupplement: createListingFaqSupplement({ fetchFaqs })
        });

        expect(fetchFaqs).not.toHaveBeenCalled();
        expect(body).toContain('### ¿Aceptan mascotas?');
    });
});
