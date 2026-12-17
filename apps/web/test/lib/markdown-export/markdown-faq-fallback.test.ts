/**
 * HOS-962 review round 2, points 4 and 6: the dedicated FAQ fallback of the
 * venue and experience twins, end to end over the REAL wiring.
 *
 * The real `.md.ts` endpoint runs with the real `venueApi`/`experiencesApi` and
 * the real `apiClient`; only `fetch` is stubbed, and it answers exactly what
 * the API routes answer (`{ success, data: { faqs: [...] } }`, see
 * `apps/api/test/routes/listing-faq-public.test.ts`), rows shaped by the real
 * public list schemas. Nothing is pre-extracted.
 */
import { ExperienceFaqPublicListOutputSchema, VenueFaqPublicListOutputSchema } from '@repo/schemas';
import type { APIContext } from 'astro';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/endpoints-slug-redirects', () => ({
    slugRedirectsApi: { resolve: vi.fn() }
}));

vi.mock('@/lib/env', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getSiteUrl: () => 'https://hospeda.com.ar/',
    getNoindexHosts: () => '',
    getApiUrl: () => 'http://api.test',
    getInternalApiUrl: () => undefined,
    getInternalRequestSecret: () => undefined
}));

import { GET as venueTwin } from '../../../src/pages/[lang]/comer-y-salir/[slug].md';
import { GET as experienceTwin } from '../../../src/pages/[lang]/experiencias/[slug].md';
import { PAYLOADS } from './markdown-fixtures';

const LISTING_ID = '55555555-5555-4555-8555-555555555555';
const FAQ_ID = (n: number) => `66666666-6666-4666-8666-66666666666${n}`;
const DETAIL_CONTROL = 'public, s-maxage=3600, stale-while-revalidate=3600';

/** One FAQ per agent-channel state: on, off, absent. */
function rows() {
    return [
        {
            id: FAQ_ID(1),
            question: 'Pregunta visible',
            answer: 'Respuesta uno, visible',
            isUsableByAi: true
        },
        {
            id: FAQ_ID(2),
            question: 'Pregunta apagada',
            answer: 'Respuesta dos, apagada',
            isUsableByAi: false
        },
        { id: FAQ_ID(3), question: 'Pregunta sin flag', answer: 'Respuesta tres, sin flag' }
    ];
}

const CASES = [
    {
        entityType: 'venue',
        segment: 'comer-y-salir',
        apiSegment: 'venues',
        twin: venueTwin,
        faqList: () =>
            VenueFaqPublicListOutputSchema.parse({
                faqs: rows().map((faq) => ({ ...faq, venueId: LISTING_ID }))
            })
    },
    {
        entityType: 'experience',
        segment: 'experiencias',
        apiSegment: 'experiences',
        twin: experienceTwin,
        faqList: () =>
            ExperienceFaqPublicListOutputSchema.parse({
                faqs: rows().map((faq) => ({ ...faq, experienceId: LISTING_ID }))
            })
    }
] as const;

type FaqAnswer =
    | { readonly kind: 'list'; readonly body: unknown; readonly noStore?: boolean }
    | { readonly kind: 'status'; readonly status: number }
    | { readonly kind: 'network' };

const fetchMock = vi.fn();

/** Routes the stubbed API: the detail by slug, and the dedicated FAQ list. */
function stubApi({
    apiSegment,
    detail,
    faqs
}: {
    readonly apiSegment: string;
    readonly detail: Record<string, unknown>;
    readonly faqs: FaqAnswer;
}) {
    fetchMock.mockImplementation(async (url: string) => {
        if (url.includes(`/${apiSegment}/slug/`)) {
            return Response.json({ success: true, data: detail });
        }
        if (url.endsWith(`/${apiSegment}/${LISTING_ID}/faqs`)) {
            if (faqs.kind === 'network') throw new TypeError('fetch failed');
            if (faqs.kind === 'status') {
                return Response.json(
                    { success: false, error: { code: 'INTERNAL_ERROR', message: 'x' } },
                    { status: faqs.status }
                );
            }
            return Response.json(
                { success: true, data: faqs.body },
                { headers: faqs.noStore ? { 'Cache-Control': 'no-store' } : {} }
            );
        }
        return Response.json({ success: false }, { status: 404 });
    });
}

async function serveTwin({
    twin,
    segment,
    slug
}: {
    readonly twin: (context: APIContext) => Response | Promise<Response>;
    readonly segment: string;
    readonly slug: string;
}) {
    const request = new Request(`https://hospeda.com.ar/es/${segment}/${slug}.md`);
    const response = await twin({ params: { lang: 'es', slug }, request } as unknown as APIContext);
    return { response, body: await response.text() };
}

beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe.each(CASES)('$entityType twin: the dedicated FAQ fallback', (c) => {
    const detail = (overrides: Record<string, unknown> = {}) => ({
        ...PAYLOADS[c.entityType],
        id: LISTING_ID,
        faqs: [],
        ...overrides
    });

    it('renders the real { faqs } envelope when the detail has none: true and absent in, false out', async () => {
        // Arrange
        stubApi({
            apiSegment: c.apiSegment,
            detail: detail(),
            faqs: { kind: 'list', body: c.faqList() }
        });

        // Act
        const { response, body } = await serveTwin({
            twin: c.twin,
            segment: c.segment,
            slug: String(PAYLOADS[c.entityType].slug)
        });

        // Assert
        expect(response.status).toBe(200);
        expect(body).toMatch(/\{#preguntas-frecuentes\}/);
        expect(body).toContain('### Pregunta visible');
        expect(body).toContain('### Pregunta sin flag');
        expect(body).not.toContain('Pregunta apagada');
        expect(body).not.toContain('Respuesta dos');
        // A complete twin is cached as a detail.
        expect(response.headers.get('Cache-Control')).toBe(DETAIL_CONTROL);
        expect(response.headers.get('Cache-Tag')).not.toBeNull();
    });

    it('keeps the embedded FAQs first and never reads the endpoint', async () => {
        stubApi({
            apiSegment: c.apiSegment,
            detail: detail({
                faqs: [
                    { id: FAQ_ID(9), question: 'Pregunta embebida', answer: 'Respuesta embebida' }
                ]
            }),
            faqs: { kind: 'list', body: c.faqList() }
        });

        const { body } = await serveTwin({
            twin: c.twin,
            segment: c.segment,
            slug: String(PAYLOADS[c.entityType].slug)
        });

        expect(body).toContain('### Pregunta embebida');
        expect(body).not.toContain('Pregunta visible');
        expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/faqs'))).toBe(false);
    });

    it('a successful EMPTY list is complete: no FAQ section, cached as a detail', async () => {
        stubApi({
            apiSegment: c.apiSegment,
            detail: detail(),
            faqs: { kind: 'list', body: { faqs: [] } }
        });

        const { response, body } = await serveTwin({
            twin: c.twin,
            segment: c.segment,
            slug: String(PAYLOADS[c.entityType].slug)
        });

        expect(body).not.toMatch(/\{#preguntas-frecuentes\}/);
        expect(response.headers.get('Cache-Control')).toBe(DETAIL_CONTROL);
        expect(response.headers.get('Cache-Tag')).not.toBeNull();
    });

    it.each([
        ['a 500', { kind: 'status', status: 500 }],
        ['a network failure', { kind: 'network' }],
        ['a 2xx the API marked no-store', { kind: 'list', body: { faqs: [] }, noStore: true }],
        ['a body that is not a FAQ list', { kind: 'list', body: { items: [] } }]
    ] as const)('%s on the needed fallback degrades: served, never cached, no tag', async (_label, faqs) => {
        stubApi({ apiSegment: c.apiSegment, detail: detail(), faqs });

        const { response } = await serveTwin({
            twin: c.twin,
            segment: c.segment,
            slug: String(PAYLOADS[c.entityType].slug)
        });

        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(response.headers.get('Cache-Tag')).toBeNull();
    });
});
