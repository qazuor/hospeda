/**
 * HOS-962 review round 1, point 1: owner text can never add a block to the
 * document's own structure.
 *
 * Parsed with `marked` (the parser the site itself uses), the document must
 * have exactly ONE H1 (the name) and only the official sections as H2, however
 * the owner's rich text is written: a `<br>` followed by `## …`, a summary that
 * starts with `# `, list and setext markers, code fences.
 */
import { marked, type Token, type Tokens } from 'marked';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/endpoints-slug-redirects', () => ({
    slugRedirectsApi: { resolve: vi.fn() }
}));

vi.mock('@/lib/env', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, getSiteUrl: () => 'https://hospeda.com.ar/', getNoindexHosts: () => '' };
});

import { serveEntityMarkdown } from '@/lib/markdown-export/markdown-response';
import {
    neutralizeBlockStart,
    richTextToMarkdown
} from '@/lib/markdown-export/rich-text-to-markdown';

/** Every heading of a Markdown document, flattened, with its depth and text. */
function headings(markdown: string): ReadonlyArray<{ depth: number; text: string }> {
    const found: Array<{ depth: number; text: string }> = [];
    const walk = (tokens: readonly Token[]) => {
        for (const token of tokens) {
            if (token.type === 'heading') {
                const heading = token as Tokens.Heading;
                found.push({ depth: heading.depth, text: heading.text });
            }
            const nested = (token as { tokens?: Token[] }).tokens;
            if (nested) walk(nested);
            const items = (token as { items?: Token[] }).items;
            if (items) walk(items);
        }
    };
    walk(marked.lexer(markdown));
    return found;
}

const HOSTILE_HTML =
    '<p>Abrimos todo el año.<br>## Horarios de verano<br># Título falso<br>- lunes<br>+ martes<br>' +
    '1. miércoles<br>2) jueves<br>===<br>---<br>```js<br>~~~<br>&gt; cita</p>' +
    '<h2>Encabezado<br>## partido</h2><ul><li>item<br>## dentro de lista</li></ul>';

describe('the twin keeps its own heading structure (review round 1, point 1)', () => {
    it('owner rich text with <br> + block markers yields no H1/H2 of its own', async () => {
        // Arrange
        const payload = {
            id: '11111111-1111-4111-8111-111111111111',
            slug: 'casa',
            name: 'Casa del Río',
            summary: '# Resumen que empieza como título',
            description: HOSTILE_HTML,
            faqs: [{ question: '## ¿Pregunta?', answer: 'Respuesta<br>## falsa sección' }]
        };

        // Act
        const response = await serveEntityMarkdown({
            entityType: 'accommodation',
            lang: 'es',
            slug: 'casa',
            request: new Request('https://hospeda.com.ar/es/alojamientos/casa.md'),
            fetchDetail: async () => ({ ok: true, data: payload })
        });
        const document = await response.text();
        const found = headings(document);

        // Assert
        expect(found.filter((h) => h.depth === 1).map((h) => h.text)).toEqual(['Casa del Río']);
        expect(found.filter((h) => h.depth === 2).map((h) => h.text)).toEqual([
            'Descripción {#descripcion}',
            'Preguntas frecuentes {#preguntas-frecuentes}'
        ]);
        // The owner's own heading is demoted below the section, never beside it.
        expect(found).toContainEqual({ depth: 3, text: 'Encabezado \\## partido' });
        // The text survives, as text.
        const html = marked.parse(document, { async: false });
        expect(html).toContain('## Horarios de verano');
        expect(html).toContain('# Resumen que empieza como título');
        expect(html).not.toMatch(/<(ol|pre|code)\b/);
        // Only the FAQ question block and the owner's demoted h2 are H3.
        expect(found.filter((h) => h.depth === 3).map((h) => h.text)).toEqual([
            'Encabezado \\## partido',
            '\\## ¿Pregunta?'
        ]);
    });

    it('converted rich text never opens a block from inside a paragraph', () => {
        const markdown = richTextToMarkdown({
            locale: 'es',
            raw: HOSTILE_HTML,
            siteOrigin: 'https://hospeda.com.ar'
        });
        const blocks = marked.lexer(markdown).filter((token) => token.type !== 'space');

        // A paragraph, the demoted heading, and the list: nothing else.
        expect(blocks.map((token) => token.type)).toEqual(['paragraph', 'heading', 'list']);
    });

    it.each([
        ['## x', '\\## x'],
        ['- x', '\\- x'],
        ['+ x', '\\+ x'],
        ['* x', '\\* x'],
        ['1. x', '1\\. x'],
        ['12) x', '12\\) x'],
        ['===', '\\==='],
        ['---', '\\---'],
        ['```js', '\\```js'],
        ['~~~', '\\~~~']
    ])('neutralizes %s', (line, expected) => {
        expect(neutralizeBlockStart({ line })).toBe(expected);
    });

    it.each([
        '#hashtag',
        '4.5 de 5',
        '-3 grados',
        '**negrita**',
        '*itálica*',
        'texto - guion'
    ])('leaves %s alone', (line) => {
        expect(neutralizeBlockStart({ line })).toBe(line);
    });
});
