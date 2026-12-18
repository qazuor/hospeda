/**
 * HOS-3146 — `answerMarkdownNotFound`, the Markdown 404 the middleware hands an
 * agent instead of the HTML error page. Only the site URL is replaced.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, getSiteUrl: () => 'https://hospeda.com.ar' };
});

import { answerMarkdownNotFound } from '@/lib/markdown-export/markdown-not-found';

const AGENT = 'text/markdown';
const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

describe('answerMarkdownNotFound', () => {
    it.each([
        ['a body-less 404', () => new Response(null, { status: 404 })],
        ["Astro's rendered HTML 404", () => new Response('<html>404</html>', { status: 404 })]
    ])('answers an agent on %s with the Markdown 404', async (_label, build) => {
        // Arrange
        const response = build();

        // Act
        const answer = await answerMarkdownNotFound({
            response,
            isNestedPass: false,
            acceptHeader: AGENT,
            locale: 'pt'
        });

        // Assert
        expect(answer?.status).toBe(404);
        expect(answer?.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
        expect(answer?.headers.get('Cache-Control')).toBe('no-store');
        expect(answer?.headers.get('Vary')).toBe('Accept');
        const body = (await answer?.text()) ?? '';
        expect(body).toContain('(https://hospeda.com.ar/llms.txt)');
        expect(body).toContain('(https://hospeda.com.ar/sitemap-index.xml)');
        expect(body).toContain('(https://hospeda.com.ar/pt/)');
        expect(response.bodyUsed || response.body === null || response.body.locked).toBe(true);
    });

    it.each([
        ['a browser', { status: 404, isNestedPass: false, acceptHeader: BROWSER }],
        ['no Accept header', { status: 404, isNestedPass: false, acceptHeader: null }],
        ['a nested pass', { status: 404, isNestedPass: true, acceptHeader: AGENT }],
        ['a 200', { status: 200, isNestedPass: false, acceptHeader: AGENT }],
        ['a 410', { status: 410, isNestedPass: false, acceptHeader: AGENT }]
    ])('leaves the HTML handling to %s', async (_label, { status, isNestedPass, acceptHeader }) => {
        const answer = await answerMarkdownNotFound({
            response: new Response(null, { status }),
            isNestedPass,
            acceptHeader,
            locale: 'es'
        });

        expect(answer).toBeNull();
    });
});
