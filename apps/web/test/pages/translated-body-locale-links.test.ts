/**
 * @file translated-body-locale-links.test.ts
 * @description A translated rich body served under `/pt/` emits `/pt/` links
 * (HOS-3171).
 *
 * Astro pages cannot be rendered through Vitest in this repo (see
 * `detail-pages-html-sanitization.test.ts`), so this suite does what the other
 * detail-page suites do: it runs the exact pipeline the page frontmatter calls
 * (`renderContent` / `richTextToMarkdown` / `renderHelpMarkdown`) with the page
 * locale, and asserts on the source that every render choke point actually
 * hands that locale over.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderHelpMarkdown } from '@/lib/help/render-help-markdown';
import { richTextToMarkdown } from '@/lib/markdown-export/rich-text-to-markdown';
import { renderContent } from '@/lib/render-content';

const SITE_ORIGIN = 'https://hospeda.com.ar';
const SRC_DIR = resolve(__dirname, '../../src');

/** A guide body translated to Portuguese that kept its Spanish author's links. */
const TRANSLATED_GUIDE_MARKDOWN = [
    '## Onde ficar',
    '',
    'Veja [as cabanas de Colón](/es/alojamientos/?tipo=cabana) e o',
    '[guia do carnaval](https://hospeda.com.ar/es/publicaciones/guia-carnaval/#mapa).',
    'Mais [destinos](/destinos/) e [o site oficial](https://www.turismo.gob.ar/es/).'
].join('\n');

/** The same body as the admin TipTap editor stores it (HTML). */
const TRANSLATED_GUIDE_HTML =
    '<p>Veja <a href="/en/eventos/carnaval/">o carnaval</a> e ' +
    '<a href="https://staging.hospeda.com.ar/es/destinos/colon/">Colón</a>.</p>';

function readSrc(relativePath: string): string {
    return readFileSync(resolve(SRC_DIR, relativePath), 'utf8');
}

describe('translated guide body under /pt/ (HOS-3171)', () => {
    it('markdown body: every internal link points to /pt/, external links stay', () => {
        // Arrange
        const raw = TRANSLATED_GUIDE_MARKDOWN;

        // Act
        const html = renderContent({ raw, siteOrigin: SITE_ORIGIN, locale: 'pt' });

        // Assert
        expect(html).toContain('href="/pt/alojamientos/?tipo=cabana"');
        expect(html).toContain(
            'href="https://hospeda.com.ar/pt/publicaciones/guia-carnaval/#mapa"'
        );
        expect(html).toContain('href="/pt/destinos/"');
        expect(html).toContain('href="https://www.turismo.gob.ar/es/"');
        expect(html).not.toMatch(/href="(?:https:\/\/hospeda\.com\.ar)?\/(?:es|en)\//);
    });

    it('TipTap HTML body: /en/ and staging /es/ links both land on /pt/ (staging made relative)', () => {
        // Arrange
        const raw = TRANSLATED_GUIDE_HTML;

        // Act
        const html = renderContent({ raw, siteOrigin: SITE_ORIGIN, locale: 'pt' });

        // Assert
        expect(html).toContain('href="/pt/eventos/carnaval/"');
        expect(html).toContain('href="/pt/destinos/colon/"');
        expect(html).not.toContain('staging.hospeda.com.ar');
    });

    it('the same body under /es/ keeps Spanish links (the rule is the page locale, not "pt")', () => {
        // Arrange
        const raw = TRANSLATED_GUIDE_HTML;

        // Act
        const html = renderContent({ raw, siteOrigin: SITE_ORIGIN, locale: 'es' });

        // Assert
        expect(html).toContain('href="/es/eventos/carnaval/"');
    });

    it('the markdown twin (.md) of a /pt/ page links to /pt/', () => {
        // Arrange — the twin keeps only absolute links (relative ones become text).
        const raw = '<p>Veja <a href="https://hospeda.com.ar/es/destinos/colon/">Colón</a>.</p>';

        // Act
        const markdown = richTextToMarkdown({ raw, siteOrigin: SITE_ORIGIN, locale: 'pt' });

        // Assert
        expect(markdown).toContain('(https://hospeda.com.ar/pt/destinos/colon/)');
        expect(markdown).not.toContain('/es/destinos/colon/');
    });

    it('help articles re-point their links at the reader locale', () => {
        // Arrange
        const markdown = 'Mirá [las preguntas](/es/preguntas-frecuentes/).';

        // Act
        const html = renderHelpMarkdown({ markdown, siteOrigin: SITE_ORIGIN, locale: 'en' });

        // Assert
        expect(html).toContain('href="/en/preguntas-frecuentes/"');
    });
});

describe('every rich-content choke point hands the page locale over (HOS-3171)', () => {
    it.each([
        'pages/[lang]/publicaciones/[slug].astro',
        'pages/[lang]/eventos/[slug].astro',
        'pages/[lang]/destinos/[...path].astro',
        'pages/[lang]/alojamientos/[slug].astro',
        'components/experience/ExperienceDescription.astro',
        'components/venue/VenueDescription.astro',
        'components/event/EventDetailOrganizerCard.astro'
    ])('%s passes `locale` to every renderContent/sanitizeHtml call', (file) => {
        // Arrange
        const src = readSrc(file);

        // Act
        const calls = [
            ...src.matchAll(/\b(?:renderContent|renderRich|sanitizeHtml)\(\{([^}]*)\}\)/g)
        ];

        // Assert
        expect(calls.length).toBeGreaterThan(0);
        for (const [, args] of calls) {
            expect(args).toMatch(/\blocale\b/);
        }
    });

    it('the post page takes the locale from the request, not a constant', () => {
        // Arrange
        const src = readSrc('pages/[lang]/publicaciones/[slug].astro');

        // Act / Assert
        expect(src).toMatch(/const locale = Astro\.locals\.locale as SupportedLocale;/);
        expect(src).toMatch(/renderContent\(\{[^}]*\blocale,?\s*\}\)/);
    });
});
